import test from 'node:test'
import assert from 'node:assert/strict'
import { execFileSync } from 'node:child_process'
import { createServer } from 'node:http'
import type { IncomingMessage, ServerResponse } from 'node:http'
import { DatabaseSync, type SQLInputValue } from 'node:sqlite'
import { existsSync, mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { TeamStore } from '../src/team-store.ts'
import { isSteerOrCorrectionMessage, planGroupMessageRouting } from '../src/company-store.ts'
import type { RoleCandidate } from '../src/company-store.ts'
import { Supervisor } from '../src/runtime.ts'
import { extractStructuredJson, verifyDiff } from '../src/runtime-helpers.ts'
import type { Snapshot } from '../src/team-store.ts'

function git(cwd: string, ...args: string[]) {
  return execFileSync('git', ['-C', cwd, ...args], {
    encoding: 'utf8',
    env: { ...process.env, GIT_OPTIONAL_LOCKS: '0' },
  }).trim()
}

function makeGitRepo(dir: string, files: Record<string, string>) {
  mkdirSync(dir, { recursive: true })
  git(dir, 'init', '-b', 'main')
  for (const [rel, body] of Object.entries(files)) {
    const full = join(dir, rel)
    mkdirSync(join(full, '..'), { recursive: true })
    writeFileSync(full, body, 'utf8')
  }
  git(dir, 'add', '-A')
  git(dir, '-c', 'user.name=T', '-c', 'user.email=t@t', '-c', 'commit.gpgsign=false', 'commit', '-m', 'init')
  return git(dir, 'rev-parse', 'HEAD')
}

async function withMockServer(
  handler: (req: IncomingMessage, res: ServerResponse, body: Record<string, unknown>, idx: number) => void | Promise<void>,
  fn: (baseUrl: string) => Promise<void>,
) {
  let calls = 0
  const srv = createServer(async (req, res) => {
    const chunks: Buffer[] = []
    for await (const c of req) chunks.push(Buffer.isBuffer(c) ? c : Buffer.from(c))
    const raw = Buffer.concat(chunks).toString('utf8')
    let parsed: Record<string, unknown> = {}
    try { parsed = raw ? JSON.parse(raw) : {} } catch { /* ignore */ }
    calls++
    await handler(req, res, parsed, calls)
  })
  await new Promise<void>(r => srv.listen(0, '127.0.0.1', () => r()))
  const port = (srv.address() as { port: number }).port
  try {
    await fn(`http://127.0.0.1:${port}/v1`)
  } finally {
    await new Promise<void>(r => { srv.closeAllConnections?.(); srv.close(() => r()) })
  }
}

async function waitFor<T>(fn: () => T | Promise<T>, timeoutMs = 8000): Promise<NonNullable<T>> {
  const deadline = Date.now() + timeoutMs
  let lastErr: unknown
  while (Date.now() < deadline) {
    try {
      const val = await fn()
      if (val) return val as NonNullable<T>
    } catch (err) {
      lastErr = err
    }
    await new Promise(r => setTimeout(r, 80))
  }
  throw lastErr instanceof Error ? lastErr : new Error('waitFor timed out')
}

function rawDb(store: TeamStore): DatabaseSync {
  return (store as unknown as { db: DatabaseSync }).db
}

test('v56 M2: migration v35, HTTP/SSE MCP persistence, auto-staffing empty employees, and :memory: isolation', () => {
  const root = mkdtempSync(join(tmpdir(), 'bench-v56-mig-'))
  const repoDir = join(root, 'repo')
  makeGitRepo(repoDir, { 'README.md': '# app\n' })
  const dbPath = join(root, 'studio.sqlite')
  const store = new TeamStore(dbPath)
  try {
    // 1. Verify v35 schema version & new tables/columns
    const ver = Number(rawDb(store).prepare('PRAGMA user_version').get()?.user_version ?? 0)
    assert.equal(ver, 35)
    const mcpCols = (rawDb(store).prepare('PRAGMA table_info(mcp_servers)').all() as { name: string }[]).map(c => c.name)
    assert.ok(mcpCols.includes('transport') && mcpCols.includes('url') && mcpCols.includes('headers_json'))
    const wrCols = (rawDb(store).prepare('PRAGMA table_info(work_runs)').all() as { name: string }[]).map(c => c.name)
    assert.ok(wrCols.includes('runtime_mode'))
    const ckCols = (rawDb(store).prepare('PRAGMA table_info(run_checkpoints)').all() as { name: string }[]).map(c => c.name)
    assert.ok(ckCols.includes('todos_json') && ckCols.includes('progress_json'))
    const trustTbl = rawDb(store).prepare("SELECT name FROM sqlite_master WHERE type='table' AND name='repo_trust'").get()
    assert.ok(trustTbl, 'repo_trust table must exist in v35')

    // 2. HTTP / SSE MCP server persistence round-trip
    store.companyCommand('companyMCPServer', 'mcp-http-1', {
      id: 'remote-docs',
      name: 'Remote Docs HTTP',
      transport: 'http',
      url: 'http://127.0.0.1:4321/mcp',
      headers: { Authorization: 'Bearer tok-123', 'X-Scope': 'docs' },
      enabled: true,
    })
    store.companyCommand('companyMCPServer', 'mcp-sse-1', {
      id: 'remote-events',
      name: 'Remote Events SSE',
      transport: 'sse',
      url: 'https://mcp.example.invalid/sse',
      headers: { 'X-Client': 'bench' },
      enabled: false,
    })
    assert.throws(() => store.companyCommand('companyMCPServer', 'mcp-bad', {
      id: 'bad-url',
      name: 'Bad URL',
      transport: 'http',
      url: 'ftp://invalid.example.com',
    }), /仅支持 http\/https/)

    const httpCfg = store.getMCPServer('remote-docs')!
    assert.equal(httpCfg.transport, 'http')
    assert.equal(httpCfg.url, 'http://127.0.0.1:4321/mcp')
    assert.deepEqual(httpCfg.headers, { Authorization: 'Bearer tok-123', 'X-Scope': 'docs' })
    const sseCfg = store.getMCPServer('remote-events')!
    assert.equal(sseCfg.transport, 'sse')
    assert.equal(sseCfg.enabled, false)

    // Reopen from disk to prove full persistence
    store.close()
    const reopened = new TeamStore(dbPath)
    try {
      const list = reopened.listMCPServers()
      assert.equal(list.length, 2)
      assert.equal(reopened.getMCPServer('remote-docs')?.url, 'http://127.0.0.1:4321/mcp')
      assert.deepEqual(reopened.getMCPServer('remote-docs')?.headers, { Authorization: 'Bearer tok-123', 'X-Scope': 'docs' })

      // 3. Fresh-project onboarding: employees: [] auto-assigns default studio roles cleanly
      const issued = reopened.issueProject('cmd-auto-staff', {
        projectId: 'fresh-proj',
        name: 'Fresh Project',
        goal: 'Build CRM dashboard',
        rootDirectory: repoDir,
        autoInitRepo: true,
        employees: [],
      })
      assert.equal(issued.projectId, 'fresh-proj')
      const bd = reopened.board('fresh-proj')
      assert.ok(bd.members.length >= 4, 'empty employees should auto-staff default studio roles')
      assert.ok(bd.companyBindings.some(b => b.role_id === 'engineering'))
      assert.ok(bd.companyBindings.some(b => b.role_id === 'qa'))

      // Explicit invalid employee still throws optimistic-lock error
      assert.throws(() => reopened.issueProject('cmd-bad-emp', {
        projectId: 'bad-emp-proj',
        name: 'Bad',
        goal: 'Fail',
        rootDirectory: repoDir,
        employees: [{ id: 'missing-emp', revision: 1, roleVersion: 1 }],
      }), /员工档案/)
    } finally {
      reopened.close()
    }

    // 4. :memory: TeamStore instances isolate materializeDesignSpecsRepo directories by instance UUID
    const mem1 = new TeamStore(':memory:')
    const mem2 = new TeamStore(':memory:')
    try {
      for (const [idx, m] of [mem1, mem2].entries()) {
        const res = m.issueProject(`cmd-m-${idx}`, {
          projectId: 'shared-proj-id',
          name: `Proj ${idx}`,
          goal: 'Isolated specs',
          rootDirectory: repoDir,
          employees: [],
        })
        m.saveStageArtifact('shared-proj-id', res.issueId!, {
          stageId: '01-prd',
          title: 'PRD',
          path: 'docs/01-prd.md',
          kind: 'prd',
          content: `# Store ${idx} PRD`,
          checkStatus: 'passed',
        })
      }
      const u1 = mem1.materializeDesignSpecsRepo('shared-proj-id')!
      const u2 = mem2.materializeDesignSpecsRepo('shared-proj-id')!
      assert.notEqual(u1.directory, u2.directory, ':memory: design-specs temp dirs must be isolated by store UUID')
      assert.match(readFileSync(join(u1.directory, '01-prd.md'), 'utf8'), /Store 0/)
      assert.match(readFileSync(join(u2.directory, '01-prd.md'), 'utf8'), /Store 1/)
    } finally {
      mem1.close()
      mem2.close()
    }
  } finally {
    rmSync(root, { recursive: true, force: true })
  }
})

test('v56 M2: idle Supervisor.tick() executes 0 write transactions and TeamStore.board() <= 20 SQLite queries', async () => {
  const root = mkdtempSync(join(tmpdir(), 'bench-v56-perf-'))
  const repoDir = join(root, 'repo')
  makeGitRepo(repoDir, { 'src/index.mjs': 'export const ok = true;\n' })
  const store = new TeamStore(join(root, 'db.sqlite'))
  const supDir = join(root, 'sup')
  mkdirSync(supDir, { recursive: true })
  const sup = new Supervisor(store, supDir)

  let prepareCalls = 0
  let execCalls = 0
  let beginImmediateCount = 0
  const origPrepare = DatabaseSync.prototype.prepare
  const origExec = DatabaseSync.prototype.exec
  DatabaseSync.prototype.prepare = function (sql: string) {
    prepareCalls++
    return origPrepare.call(this, sql)
  }
  DatabaseSync.prototype.exec = function (sql: string) {
    execCalls++
    if (/^\s*BEGIN\s+IMMEDIATE/i.test(String(sql))) beginImmediateCount++
    return origExec.call(this, sql)
  }

  try {
    store.issueProject('cmd-perf', {
      projectId: 'perf-proj',
      name: 'Perf Check',
      goal: 'Measure board & idle tick SQLite overhead',
      rootDirectory: repoDir,
      autoInitRepo: true,
      employees: [],
    })

    // Measure TeamStore.board() query count
    prepareCalls = 0
    execCalls = 0
    const bd = store.board('perf-proj')
    assert.ok(bd.members.length >= 4)
    assert.ok(prepareCalls <= 20, `Before: 88-99 queries; After expected <= 20, got ${prepareCalls}`)

    // Measure 10 consecutive idle Supervisor.tick() cycles -> 0 write transactions
    prepareCalls = 0
    beginImmediateCount = 0
    for (let i = 0; i < 10; i++) {
      sup.tick()
    }
    assert.equal(beginImmediateCount, 0, `Idle Supervisor.tick() must execute 0 BEGIN IMMEDIATE write tx, got ${beginImmediateCount}`)
  } finally {
    DatabaseSync.prototype.prepare = origPrepare
    DatabaseSync.prototype.exec = origExec
    await sup.close()
    store.close()
    rmSync(root, { recursive: true, force: true })
  }
})

test('v56 M2: fast_chat lane is isolated from 4 blocked Ask heavy runs and AbortSignal propagates across close() and steer', async () => {
  const root = mkdtempSync(join(tmpdir(), 'bench-v56-lane-'))
  const repos: string[] = []
  for (let i = 0; i < 4; i++) {
    const rd = join(root, `repo-${i}`)
    makeGitRepo(rd, { 'src/app.mjs': `export const id = ${i};\n` })
    repos.push(rd)
  }

  const abortsSeen: string[] = []
  let markSlowStarted!: () => void
  const slowStarted = new Promise<void>(resolve => { markSlowStarted = resolve })
  await withMockServer(async (req, res, body, idx) => {
    const msgs = (body.messages ?? []) as { role: string; content: string | null }[]
    const sys = msgs[0]?.content ?? ''
    const user = msgs.filter(m => m.role === 'user').map(m => m.content ?? '').join('\n')
    const lastTool = [...msgs].reverse().find(m => m.role === 'tool')?.content ?? ''

    if (sys.includes('Person Agent') && user.includes('SLOW_ABORT_TEST') && !user.includes('switch to sqlite')) {
      markSlowStarted()
      // Deliberately hold stream open until aborted by steer or close()
      await new Promise<void>(resolveHold => {
        const tm = setTimeout(resolveHold, 10000)
        res.on('close', () => {
          if (!res.writableEnded) abortsSeen.push('slow_chat_closed')
          clearTimeout(tm)
          resolveHold()
        })
      })
      if (!res.writableEnded) {
        res.writeHead(200, { 'Content-Type': 'application/json' })
        res.end(JSON.stringify({
          model: 'mock-m',
          choices: [{ message: { role: 'assistant', content: 'stale answer\n```memories\n[{"kind":"lesson","title":"SHOULD_NOT_SAVE","body":"aborted"}]\n```' } }],
        }))
      }
      return
    }

    if (sys.includes('Person Agent')) {
      res.writeHead(200, { 'Content-Type': 'application/json' })
      res.end(JSON.stringify({
        model: 'mock-chat',
        usage: { total_tokens: 18 },
        choices: [{ message: { role: 'assistant', content: `FAST_CHAT_OK (${idx})` } }],
      }))
      return
    }

    // Heavy work_run attempts to invoke run_shell (blocked in 'ask' permission mode)
    if (!lastTool) {
      res.writeHead(200, { 'Content-Type': 'application/json' })
      res.end(JSON.stringify({
        model: 'mock-eng',
        usage: { total_tokens: 20 },
        choices: [{
          message: {
            role: 'assistant',
            content: null,
            tool_calls: [{ id: `sh-${idx}`, type: 'function', function: { name: 'run_shell', arguments: '{"command":"node -e \\"process.exit(0)\\""}' } }],
          },
        }],
      }))
      return
    }
    res.writeHead(200, { 'Content-Type': 'application/json' })
    res.end(JSON.stringify({
      model: 'mock-eng',
      usage: { total_tokens: 10 },
      choices: [{ message: { role: 'assistant', content: null, tool_calls: [{ id: `sub-${idx}`, type: 'function', function: { name: 'submit_deliverable', arguments: '{"summary":"done"}' } }] } }],
    }))
  }, async mockUrl => {
    const store = new TeamStore(join(root, 'db.sqlite'))
    const supDir = join(root, 'sup')
    mkdirSync(supDir, { recursive: true })
    const sup = new Supervisor(store, supDir)
    try {
      store.companyCommand('companyModelConnection', 'conn-1', {
        id: 'mock-conn', name: 'Mock', protocol: 'openai', baseUrl: mockUrl,
        credentialEnv: '', defaultModel: 'mock-m', thinking: false, applyAllRoles: true,
      })
      store.companyCommand('companyEmployee', 'emp-e', { id: 'emp-eng', name: 'Ethan', roleId: 'engineering', concurrency: 8, expected: 0 })
      store.companyCommand('companyEmployee', 'emp-p', { id: 'emp-pm', name: 'Maya', roleId: 'pm', concurrency: 2, expected: 0 })
      const ov = store.companyOverview()
      const rv = (r: string) => Number(ov.roles.find(x => x.id === r)?.version ?? 1)
      const issued = store.issueProject('iss-lane', {
        projectId: 'lane-proj',
        name: 'Lane Isolation',
        goal: 'Fill 4 heavy_work Ask slots and still answer fast_chat',
        rootDirectory: repos[0],
        employees: [
          { id: 'emp-eng', revision: 1, roleVersion: rv('engineering') },
          { id: 'emp-pm', revision: 1, roleVersion: rv('pm') },
        ],
      })
      const bd0 = store.board('lane-proj')
      const engM = bd0.members.find(m => m.name === 'Ethan')!
      const pmM = bd0.members.find(m => m.name === 'Maya')!
      const rules = repos.map((rd, i) => {
        const repoId = `r${i}`
        store.bindRepository({ commandId: `b-${i}`, projectId: 'lane-proj', expectedRevision: 0, repoId, directory: rd, baselineBranch: 'main' })
        store.dispatch('lane-proj', 'command', `cmd-${i}`, { repoId, id: 'verify', executable: process.execPath, args: ['-e', 'process.exit(0)'], directory: '.' })
        const bCommit = git(rd, 'rev-parse', 'HEAD')
        return { repoId, baseline: bCommit, paths: ['src'], anchors: [], checks: [{ repoId, id: 'verify', version: 1 }] }
      })
      store.dispatch('lane-proj', 'member', 'm-grant', {
        id: engM.id, name: engM.name, roleId: engM.role_id, roleVersion: engM.role_version,
        concurrency: 8,
        grants: { r0: 'write', r1: 'write', r2: 'write', r3: 'write' },
      })
      const spec = store.dispatch('lane-proj', 'spec', 'sp-lane', { issueId: issued.issueId, description: '4 heavy runs', rules, scenarios: [] }) as { id: string; digest: string }
      store.dispatch('lane-proj', 'decideSpec', 'dec-lane', { id: spec.id, digest: spec.digest, approve: true })
      store.dispatch('lane-proj', 'setPermissionMode', 'pm-ask', { mode: 'ask' })

      const runIds: string[] = []
      for (let i = 0; i < 4; i++) {
        const t = store.dispatch('lane-proj', 'task', `t-${i}`, { issueId: issued.issueId, repoId: `r${i}`, title: `Task ${i}`, memberId: engM.id }) as { id: string }
        const r = store.dispatch('lane-proj', 'run', `r-${i}`, { taskId: t.id }) as { id: string }
        runIds.push(r.id)
      }

      // Wait until all 4 heavy runs are active and waiting on pending Ask tool_approvals!
      await waitFor(() => {
        const b = store.board('lane-proj')
        return b.toolApprovals.filter(a => a.status === 'pending').length === 4 ? b : null
      }, 10000)

      // Now send a fast_chat message while all 4 heavy_work slots are blocked!
      store.dispatch('lane-proj', 'post', 'msg-fast', { body: '@Maya summarize status quickly', memberId: String(pmM.id) })
      const chatDone = await waitFor(() => {
        const b = store.board('lane-proj')
        const m = b.messages.find((x: Record<string, unknown>) => x.body && String(x.body).includes('summarize status')) as Record<string, unknown> | undefined
        return m && m.reply_state === 'done' ? m : null
      }, 5000)
      assert.match(String(chatDone.reply_body), /FAST_CHAT_OK/)

      // Verify steer preempts in-flight chat cleanly and prevents stale memory writes
      store.dispatch('lane-proj', 'post', 'msg-slow', { body: '@Maya SLOW_ABORT_TEST run' })
      await slowStarted
      store.dispatch('lane-proj', 'post', 'msg-steer', { body: '@Maya stop, switch to sqlite instead' })
      await waitFor(() => {
        const b = store.board('lane-proj')
        const steerMsg = b.messages.find(m => String(m.body).includes('switch to sqlite'))
        return steerMsg && steerMsg.reply_state === 'done' ? steerMsg : null
      }, 6000)
      assert.equal(store.listEmployeeMemories('emp-pm').some(m => m.title === 'SHOULD_NOT_SAVE'), false)

      // Verify stop cancels pending tool approvals on stopped/paused runs
      store.dispatch('lane-proj', 'stop', 'stop-0', { runId: runIds[0] })
      const afterStop = store.board('lane-proj')
      const r0Approvals = afterStop.toolApprovals.filter(a => a.run_id === runIds[0])
      assert.ok(r0Approvals.every(a => a.status === 'rejected'), '#stop must cancel pending tool_approvals')

      // Close supervisor cleanly -> aborts remaining Ask approval waiters immediately
      await sup.close()
      assert.ok(abortsSeen.length >= 1, 'AbortSignal should terminate open in-flight HTTP request')
    } finally {
      await sup.close()
      store.close()
      rmSync(root, { recursive: true, force: true })
    }
  })
})

test('v56 M2: unified capacity ledger, in-process crash recovery, reconcileRun, and pool sync', () => {
  const root = mkdtempSync(join(tmpdir(), 'bench-v56-rec-'))
  const repoDir = join(root, 'repo')
  const baseCommit = makeGitRepo(repoDir, { 'src/a.mjs': 'export const a = 1;\n' })
  const store = new TeamStore(join(root, 'db.sqlite'))
  try {
    store.companyCommand('companyModelConnection', 'conn-rec', {
    id: 'conn-rec', name: 'RecConn', protocol: 'openai', baseUrl: 'http://127.0.0.1:19999/v1',
    credentialEnv: '', defaultModel: 'mock-m', thinking: false, applyAllRoles: true,
  })
  store.companyCommand('companyEmployee', 'emp-e', { id: 'emp-e', name: 'Ethan', roleId: 'engineering', concurrency: 1, expected: 0 })
    const ov = store.companyOverview()
    const engRv = Number(ov.roles.find(r => r.id === 'engineering')?.version ?? 1)
    const issued = store.issueProject('iss-rec', {
      projectId: 'rec-proj', name: 'Recovery', goal: 'Test recovery & capacity', rootDirectory: repoDir,
      employees: [{ id: 'emp-e', revision: 1, roleVersion: engRv }],
    })
    store.bindRepository({ commandId: 'repo-1', projectId: 'rec-proj', expectedRevision: 0, repoId: 'app', directory: repoDir, baselineBranch: 'main' })
    const bd = store.board('rec-proj')
    const m = bd.members[0]
    store.dispatch('rec-proj', 'member', 'm-wr', {
      id: m.id, name: m.name, roleId: m.role_id, roleVersion: m.role_version, concurrency: 1, grants: { app: 'write' },
    })
    store.dispatch('rec-proj', 'command', 'cmd-v', { repoId: 'app', id: 'verify', executable: process.execPath, args: ['-e', 'process.exit(0)'] })
    const spec = store.dispatch('rec-proj', 'spec', 'sp-rec', {
      issueId: issued.issueId, description: 'rec', rules: [{ repoId: 'app', baseline: baseCommit, paths: ['src'], anchors: [], checks: [{ repoId: 'app', id: 'verify', version: 1 }] }], scenarios: [],
    }) as { id: string; digest: string }
    store.dispatch('rec-proj', 'decideSpec', 'dec-rec', { id: spec.id, digest: spec.digest, approve: true })
    const t1 = store.dispatch('rec-proj', 'task', 'tk-1', { issueId: issued.issueId, repoId: 'app', title: 'T1', memberId: m.id }) as { id: string }
    const r1 = store.dispatch('rec-proj', 'run', 'rn-1', { taskId: t1.id }) as { id: string }

    // Unified capacity: active running chat_reply blocks heavy claimPreparation when employee concurrency = 1
    rawDb(store).prepare(`INSERT INTO chat_replies(message_id,project_id,room,employee_id,member_id,name,model,state,snapshot,question)
      VALUES ('chat-busy','rec-proj','project/rec-proj','emp-e',?,'Ethan','m','running','{}','hi')`).run(m.id as SQLInputValue)
    assert.equal(store.getActiveConcurrencyUsage('rec-proj', String(m.id), 'emp-e').activeTotal, 1)
    assert.equal(store.claimPreparation(r1.id), false, 'active chat_reply must count toward unified capacity for heavy work_run')
    store.settleReply('chat-busy', 'done', 'ok')
    assert.equal(store.claimPreparation(r1.id), true)

    // In-process run uses runtime_mode='in_process' and child_pid=NULL -> recoverRuns marks 'failed' + syncs role_task_pool
    store.setRunning(r1.id, null, 'in_process')
    const runningRow = store.run('rec-proj', r1.id)
    assert.equal(runningRow.child_pid, null)
    assert.equal(runningRow.runtime_mode, 'in_process')

    // Also create a synthetic external 'running' run with dead PGID -> recoverRuns marks 'unknown', reconcileRun clears & syncs pool
    const t2 = store.dispatch('rec-proj', 'task', 'tk-2', { issueId: issued.issueId, repoId: 'app', title: 'T2', memberId: m.id }) as { id: string }
    const r2 = store.dispatch('rec-proj', 'run', 'rn-2', { taskId: t2.id }) as { id: string }
    rawDb(store).prepare("UPDATE work_runs SET status='running', child_pid=9999999, runtime_mode='external' WHERE id=?").run(r2.id)
    store.updatePoolTaskByRef(r2.id, 'running')

    store.recoverRuns()
    assert.equal(store.run('rec-proj', r1.id).status, 'failed', 'in_process interrupted run must recover directly to failed without PID wedging')
    assert.equal(store.run('rec-proj', r2.id).status, 'unknown', 'external interrupted run moves to unknown for reconciliation')
    const poolR1 = rawDb(store).prepare('SELECT state FROM role_task_pool WHERE ref_id=?').get(r1.id)
    assert.equal(poolR1?.state, 'failed')

    store.reconcileRun('rec-proj', r2.id)
    assert.equal(store.run('rec-proj', r2.id).status, 'failed')
    const poolR2 = rawDb(store).prepare('SELECT state FROM role_task_pool WHERE ref_id=?').get(r2.id)
    assert.equal(poolR2?.state, 'failed', 'reconcileRun must keep role_task_pool in sync')
  } finally {
    store.close()
    rmSync(root, { recursive: true, force: true })
  }
})

test('v56 M2: checkpoint rewind rejects running / missing workspace, cleans untracked ghosts, restores todos and resume_commit', () => {
  const root = mkdtempSync(join(tmpdir(), 'bench-v56-ckpt-'))
  const repoDir = join(root, 'repo')
  const baseCommit = makeGitRepo(repoDir, { 'src/app.mjs': 'export const v = 0;\n' })
  const wsDir = join(root, 'wt')
  git(repoDir, '-c', 'core.hooksPath=/dev/null', 'worktree', 'add', '--detach', wsDir, baseCommit)
  const store = new TeamStore(join(root, 'db.sqlite'))
  try {
    store.companyCommand('companyModelConnection', 'conn-ck', {
    id: 'conn-ck', name: 'CkConn', protocol: 'openai', baseUrl: 'http://127.0.0.1:19998/v1',
    credentialEnv: '', defaultModel: 'mock-m', thinking: false, applyAllRoles: true,
  })
  store.companyCommand('companyEmployee', 'emp-e', { id: 'emp-e', name: 'Ethan', roleId: 'engineering', concurrency: 1, expected: 0 })
    const ov = store.companyOverview()
    const engRv = Number(ov.roles.find(r => r.id === 'engineering')?.version ?? 1)
    const issued = store.issueProject('iss-ck', {
      projectId: 'ck-proj', name: 'Ck', goal: 'Checkpoint', rootDirectory: repoDir,
      employees: [{ id: 'emp-e', revision: 1, roleVersion: engRv }],
    })
    store.bindRepository({ commandId: 'repo-ck', projectId: 'ck-proj', expectedRevision: 0, repoId: 'app', directory: repoDir, baselineBranch: 'main' })
    const m = store.board('ck-proj').members[0]
    store.dispatch('ck-proj', 'member', 'm-ck', { id: m.id, name: m.name, roleId: m.role_id, roleVersion: m.role_version, concurrency: 1, grants: { app: 'write' } })
    store.dispatch('ck-proj', 'command', 'cmd-ck', { repoId: 'app', id: 'verify', executable: process.execPath, args: ['-e', 'process.exit(0)'] })
    const spec = store.dispatch('ck-proj', 'spec', 'sp-ck', {
      issueId: issued.issueId, description: 'ck', rules: [{ repoId: 'app', baseline: baseCommit, paths: ['src'], anchors: [], checks: [{ repoId: 'app', id: 'verify', version: 1 }] }], scenarios: [],
    }) as { id: string; digest: string }
    store.dispatch('ck-proj', 'decideSpec', 'dec-ck', { id: spec.id, digest: spec.digest, approve: true })
    const t = store.dispatch('ck-proj', 'task', 'tk-ck', { issueId: issued.issueId, repoId: 'app', title: 'Ck', memberId: m.id }) as { id: string }
    const r = store.dispatch('ck-proj', 'run', 'rn-ck', { taskId: t.id }) as { id: string }
    store.claimPreparation(r.id)
    store.setWorkspace(r.id, wsDir)
    store.setRunning(r.id, null, 'in_process')

    // Helper: capture isolated tree commit just like Supervisor.#captureStepCheckpoint
    const snapTree = (tmpIdxName: string) => {
      const idxPath = join(root, tmpIdxName)
      const env = { ...process.env, GIT_OPTIONAL_LOCKS: '0', GIT_INDEX_FILE: idxPath }
      execFileSync('git', ['-C', wsDir, 'add', '-A'], { env })
      const tree = execFileSync('git', ['-C', wsDir, 'write-tree'], { env, encoding: 'utf8' }).trim()
      const commit = execFileSync('git', ['-C', wsDir, 'commit-tree', tree, '-p', baseCommit, '-m', 'ckpt'], { env, encoding: 'utf8' }).trim()
      rmSync(idxPath, { force: true })
      return commit
    }

    // Step 1: modify tracked file + add untracked step1 file + todo snapshot
    writeFileSync(join(wsDir, 'src', 'app.mjs'), 'export const v = 1;\n', 'utf8')
    writeFileSync(join(wsDir, 'src', 'step1.mjs'), 'export const s1 = true;\n', 'utf8')
    const todosStep1 = [{ id: 't1', title: 'Step 1 done', status: 'done' }]
    store.recordRunTodos(r.id, todosStep1)
    const ck1Commit = snapTree('.idx1')
    const ck1Id = store.recordRunCheckpoint({ projectId: 'ck-proj', runId: r.id, step: 1, toolName: 'write_file', touchedPath: 'src/step1.mjs', treeCommit: ck1Commit })

    // Step 2: overwrite app.mjs + create nested untracked ghost file
    writeFileSync(join(wsDir, 'src', 'app.mjs'), 'export const v = 2;\n', 'utf8')
    mkdirSync(join(wsDir, 'src', 'nested'), { recursive: true })
    writeFileSync(join(wsDir, 'src', 'nested', 'ghost.mjs'), 'export const ghost = true;\n', 'utf8')
    store.recordRunTodos(r.id, [{ id: 't1', title: 'Step 1 done', status: 'done' }, { id: 't2', title: 'Step 2', status: 'in_progress' }])
    const ck2Commit = snapTree('.idx2')
    store.recordRunCheckpoint({ projectId: 'ck-proj', runId: r.id, step: 2, toolName: 'write_file', touchedPath: 'src/nested/ghost.mjs', treeCommit: ck2Commit })

    // Reject rewind while running
    assert.throws(() => store.dispatch('ck-proj', 'rewindCheckpoint', 'rw-running', { runId: r.id, checkpointId: ck1Id }), /已暂停|paused/)

    // Pause run -> rewind to ck1 cleanly
    store.finishRun(store.run('ck-proj', r.id), { status: 'paused', detail: 'paused for rewind', checkpoint: ck2Commit })
    const rwRes = store.dispatch('ck-proj', 'rewindCheckpoint', 'rw-ok', { runId: r.id, checkpointId: ck1Id }) as {
      ok: boolean; resumeCommit: string; removedUntracked: string[]
    }
    assert.equal(rwRes.ok, true)
    assert.equal(rwRes.resumeCommit, ck1Commit)
    assert.equal(readFileSync(join(wsDir, 'src', 'app.mjs'), 'utf8'), 'export const v = 1;\n')
    assert.equal(existsSync(join(wsDir, 'src', 'step1.mjs')), true)
    assert.equal(existsSync(join(wsDir, 'src', 'nested', 'ghost.mjs')), false, 'post-checkpoint untracked ghost must be removed')
    assert.equal(existsSync(join(wsDir, 'src', 'nested')), false, 'empty post-checkpoint dir must be pruned')
    assert.equal(git(wsDir, 'rev-parse', 'HEAD'), baseCommit, 'HEAD must stay untouched')

    const runAfter = store.run('ck-proj', r.id)
    assert.equal(runAfter.resume_commit, ck1Commit)
    assert.deepEqual(JSON.parse(String(runAfter.todos)), todosStep1)

    // Delete workspace -> refuse fallback to repo.directory!
    rmSync(wsDir, { recursive: true, force: true })
    assert.throws(() => store.dispatch('ck-proj', 'rewindCheckpoint', 'rw-no-ws', { runId: r.id, checkpointId: ck1Id }), /拒绝回退主仓库|工作区不存在/)
    assert.equal(readFileSync(join(repoDir, 'src', 'app.mjs'), 'utf8'), 'export const v = 0;\n', 'main repo must never be touched on rewind')
  } finally {
    store.close()
    rmSync(root, { recursive: true, force: true })
  }
})

test('v56 M2: QA contract lock recovery from repo.directory, fail-closed 0-anchor, path boundaries, verifyDiff bilingual lock, and scoped mock promotion', () => {
  const root = mkdtempSync(join(tmpdir(), 'bench-v56-qa-'))
  const repoDir = join(root, 'repo')
  const baseCommit = makeGitRepo(repoDir, {
    'docs/02-design.md': '# Design v1\n',
    'src/index.mjs': 'export const ok = true;\n',
    'package.json': '{"name":"app"}\n',
  })
  const store = new TeamStore(join(root, 'db.sqlite'))
  try {
    store.companyCommand('companyModelConnection', 'conn-qa-lock', {
    id: 'conn-qa-lock', name: 'QALockConn', protocol: 'openai', baseUrl: 'http://127.0.0.1:19997/v1',
    credentialEnv: '', defaultModel: 'mock-m', thinking: false, applyAllRoles: true,
  })
  store.companyCommand('companyEmployee', 'emp-q', { id: 'emp-q', name: 'Claire', roleId: 'qa', concurrency: 2, expected: 0 })
    store.companyCommand('companyEmployee', 'emp-e', { id: 'emp-e', name: 'Ethan', roleId: 'engineering', concurrency: 2, expected: 0 })
    const ov = store.companyOverview()
    const rv = (r: string) => Number(ov.roles.find(x => x.id === r)?.version ?? 1)
    const issued = store.issueProject('iss-qa', {
      projectId: 'qa-proj', name: 'QA Lock', goal: 'Lock QA & enforce path separation', rootDirectory: repoDir,
      employees: [
        { id: 'emp-q', revision: 1, roleVersion: rv('qa') },
        { id: 'emp-e', revision: 1, roleVersion: rv('engineering') },
      ],
    })
    store.bindRepository({ commandId: 'repo-qa', projectId: 'qa-proj', expectedRevision: 0, repoId: 'app', directory: repoDir, baselineBranch: 'main' })
    const bd = store.board('qa-proj')
    const qaM = bd.members.find(m => m.name === 'Claire')!
    const engM = bd.members.find(m => m.name === 'Ethan')!
    store.dispatch('qa-proj', 'member', 'mq', { id: qaM.id, name: qaM.name, roleId: qaM.role_id, roleVersion: qaM.role_version, concurrency: 2, grants: { app: 'write' } })
    store.dispatch('qa-proj', 'member', 'me', { id: engM.id, name: engM.name, roleId: engM.role_id, roleVersion: engM.role_version, concurrency: 2, grants: { app: 'write' } })
    store.dispatch('qa-proj', 'command', 'cmd-qa', { repoId: 'app', id: 'verify', executable: process.execPath, args: ['-e', 'process.exit(0)'] })

    const spec = store.dispatch('qa-proj', 'spec', 'sp-qa', {
      issueId: issued.issueId,
      description: 'QA & Build boundary spec',
      rules: [{ repoId: 'app', baseline: baseCommit, paths: ['docs', 'test', 'src', 'package.json'], anchors: [], checks: [{ repoId: 'app', id: 'verify', version: 1 }] }],
      scenarios: [],
      milestones: [
        { id: 'M2', title: 'QA Contract', stageKind: 'qa_contract', goal: 'Write tests' },
        { id: 'M3', title: 'Build', stageKind: 'build', goal: 'Implement' },
      ],
    }) as { id: string; digest: string }
    store.dispatch('qa-proj', 'decideSpec', 'dec-qa', { id: spec.id, digest: spec.digest, approve: true })
    const tQa = store.dispatch('qa-proj', 'task', 't-qa', { issueId: issued.issueId, repoId: 'app', title: 'M2 QA', milestoneId: 'M2', stageKind: 'qa_contract' }) as { id: string }
    const tBuild = store.dispatch('qa-proj', 'task', 't-build', { issueId: issued.issueId, repoId: 'app', title: 'M3 Build', milestoneId: 'M3', stageKind: 'build', dependencies: [tQa.id] }) as { id: string }

    // 1. Schedule M2 qa_contract -> paths restricted strictly to test/ / tests/ (NOT src/, package.json, docs/)
    const qaSched = store.dispatch('qa-proj', 'run', 'run-qa', { taskId: tQa.id }) as { id: string }
    const qaRun = store.run('qa-proj', qaSched.id)
    const qaSnap = JSON.parse(qaRun.snapshot) as Snapshot
    assert.deepEqual(qaSnap.rule.paths, ['test'])

    // Simulate qa_contract producing 0 test changes -> accept with baseCommit -> build MUST fail closed!
    store.claimPreparation(qaSched.id)
    store.finishRun(store.run('qa-proj', qaSched.id), { status: 'accepted', detail: 'empty qa', commit: baseCommit })
    assert.throws(
      () => store.dispatch('qa-proj', 'run', 'run-build-zero', { taskId: tBuild.id }),
      /0 locked anchors|未生成任何可锁定测试锚点/,
      'build stage must fail closed when qa_contract produced 0 locked anchors',
    )

    // 2. Simulate qa_contract committing test/qa.test.mjs in worktree, THEN deleting worktree -> build MUST recover anchor from repo.directory!
    const qaWs = join(root, 'qa-wt-temp')
    git(repoDir, '-c', 'core.hooksPath=/dev/null', 'worktree', 'add', '--detach', qaWs, baseCommit)
    mkdirSync(join(qaWs, 'test'), { recursive: true })
    writeFileSync(join(qaWs, 'test', 'qa.test.mjs'), 'import assert from "node:assert"; assert.ok(true);\n', 'utf8')
    git(qaWs, 'add', '-A')
    git(qaWs, '-c', 'user.name=Q', '-c', 'user.email=q@t', '-c', 'commit.gpgsign=false', 'commit', '-m', 'qa commit')
    const qaCommit = git(qaWs, 'rev-parse', 'HEAD')
    // Remove worktree directory before scheduling downstream build
    git(repoDir, 'worktree', 'remove', '--force', qaWs)
    assert.equal(existsSync(qaWs), false)

    rawDb(store).prepare("UPDATE work_runs SET workspace=?, commit_sha=?, status='accepted' WHERE id=?").run(qaWs, qaCommit, qaSched.id)
    const buildSched = store.dispatch('qa-proj', 'run', 'run-build-ok', { taskId: tBuild.id }) as { id: string }
    const buildSnap = JSON.parse(store.run('qa-proj', buildSched.id).snapshot) as Snapshot
    assert.ok(buildSnap.rule.anchors.some(a => a.file === 'test/qa.test.mjs'), 'must recover qa anchor from repo.directory when worktree deleted')
    assert.ok(buildSnap.rule.anchors.some(a => a.file === 'docs/02-design.md'), 'build must lock docs/02-design.md read-only')
    assert.equal(buildSnap.rule.paths.includes('test'), false)
    assert.equal(buildSnap.rule.paths.includes('docs'), false)

    // Verify verifyDiff bilingual locked-contract error AND build test/ addition guard
    const buildWs = join(root, 'build-wt')
    git(repoDir, '-c', 'core.hooksPath=/dev/null', 'worktree', 'add', '--detach', buildWs, qaCommit)
    writeFileSync(join(buildWs, 'test', 'qa.test.mjs'), '// tampered\n', 'utf8')
    git(buildWs, 'add', '-A')
    git(buildWs, '-c', 'user.name=B', '-c', 'user.email=b@t', '-c', 'commit.gpgsign=false', 'commit', '-m', 'tamper qa')
    const tamperCommit = git(buildWs, 'rev-parse', 'HEAD')
    assert.throws(
      () => verifyDiff({ ...buildSnap, rule: { ...buildSnap.rule, paths: [...buildSnap.rule.paths, 'test'] }, stageKind: undefined }, buildWs, tamperCommit),
      /Locked QA contract modified \(test\/qa\.test\.mjs\) \/ 锁定契约发生变化：test\/qa\.test\.mjs/,
    )
    // Even adding a new test/extra.test.mjs on build stage is blocked
    const cheatWs = join(root, 'cheat-wt')
    git(repoDir, '-c', 'core.hooksPath=/dev/null', 'worktree', 'add', '--detach', cheatWs, qaCommit)
    writeFileSync(join(cheatWs, 'test', 'extra.test.mjs'), '// added cheat test\n', 'utf8')
    git(cheatWs, 'add', '-A')
    git(cheatWs, '-c', 'user.name=B', '-c', 'user.email=b@t', '-c', 'commit.gpgsign=false', 'commit', '-m', 'add test')
    const addTestCommit = git(cheatWs, 'rev-parse', 'HEAD')
    assert.throws(
      () => verifyDiff(buildSnap, cheatWs, addTestCommit),
      /Build stage cannot modify locked contract or design path|变更超出方案写入范围/,
    )

    // 3. Scoped mock promotion must ONLY promote features matching verifiedRealEnvKeys (not unrelated keys on allMocksCleared)
    store.dispatch('qa-proj', 'saveFeature', 'f-db', { issueId: issued.issueId, id: 'F-DB', title: 'PostgreSQL persistence', acceptance: 'DATABASE_URL connected', status: 'failing', evidence: 'Mock DB via DATABASE_URL fallback' })
    store.dispatch('qa-proj', 'saveFeature', 'f-pay', { issueId: issued.issueId, id: 'F-PAY', title: 'Stripe Checkout', acceptance: 'STRIPE_API_KEY billing', status: 'failing', evidence: 'Mock Stripe sandbox via STRIPE_API_KEY' })
    assert.ok(issued.issueId)
    store.updateFeatureStatuses('qa-proj', issued.issueId, [
      { id: 'F-DB', status: 'mocked_pass', evidence: 'Mock DB via DATABASE_URL fallback' },
      { id: 'F-PAY', status: 'mocked_pass', evidence: 'Mock Stripe sandbox via STRIPE_API_KEY' },
    ])
    const prom = store.promoteMockedFeaturesAfterRealInfraBind('qa-proj', { verifiedRealEnvKeys: ['DATABASE_URL'], allMocksCleared: true })
    assert.deepEqual(prom.promoted, ['F-DB'])
    const featsAfter = store.listFeatures('qa-proj', issued.issueId)
    assert.equal(featsAfter.find(f => f.id === 'F-DB')?.status, 'passing')
    assert.equal(featsAfter.find(f => f.id === 'F-PAY')?.status, 'mocked_pass', 'unrelated mocked feature MUST remain mocked_pass')
  } finally {
    store.close()
    rmSync(root, { recursive: true, force: true })
  }
})

test('v56 M2: fail-closed #runIndependentQA when judge throws & single-file cumulativeTestFiles enforcement', async () => {
  const root = mkdtempSync(join(tmpdir(), 'bench-v56-failqa-'))
  const repoDir = join(root, 'repo')
  makeGitRepo(repoDir, { 'src/app.mjs': 'export const ok = true;\n' })
  await withMockServer(async (_req, res, body) => {
    const msgs = (body.messages ?? []) as { role: string; content: string | null }[]
    const sys = msgs[0]?.content ?? ''
    const lastTool = [...msgs].reverse().find(m => m.role === 'tool')?.content ?? ''

    // Independent QA evaluator throws HTTP 500 -> MUST fail closed (NOT ready/accepted)!
    if (sys.includes('独立验收测试评审官')) {
      res.writeHead(500, { 'Content-Type': 'application/json' })
      res.end(JSON.stringify({ error: { message: 'QA gateway unavailable' } }))
      return
    }
    if (!lastTool) {
      res.writeHead(200, { 'Content-Type': 'application/json' })
      res.end(JSON.stringify({
        model: 'mock-eng', usage: { total_tokens: 15 },
        choices: [{ message: { role: 'assistant', content: null, tool_calls: [{ id: 'w1', type: 'function', function: { name: 'write_file', arguments: '{"path":"src/app.mjs","content":"export const ok = 42;\\n"}' } }] } }],
      }))
      return
    }
    res.writeHead(200, { 'Content-Type': 'application/json' })
    res.end(JSON.stringify({
      model: 'mock-eng', usage: { total_tokens: 10 },
      choices: [{ message: { role: 'assistant', content: null, tool_calls: [{ id: 's1', type: 'function', function: { name: 'submit_deliverable', arguments: '{"summary":"done"}' } }] } }],
    }))
  }, async mockUrl => {
    const store = new TeamStore(join(root, 'db.sqlite'))
    const supDir = join(root, 'sup')
    mkdirSync(supDir, { recursive: true })
    const sup = new Supervisor(store, supDir)
    try {
      store.companyCommand('companyModelConnection', 'conn-qa', {
        id: 'mock-conn', name: 'Mock', protocol: 'openai', baseUrl: mockUrl,
        credentialEnv: '', defaultModel: 'mock-m', thinking: false, applyAllRoles: true,
      })
      const issued = store.issueProject('iss-failqa', {
        projectId: 'failqa-proj', name: 'FailClosed QA', goal: 'Ensure QA failure blocks acceptance',
        rootDirectory: repoDir, autoInitRepo: true, employees: [],
      })
      const bd = store.board('failqa-proj')
      const engM = bd.members.find(m => m.name === 'Ethan')!
      store.dispatch('failqa-proj', 'command', 'cmd-ok', { repoId: 'app', id: 'verify', executable: process.execPath, args: ['-e', 'process.exit(0)'] })
      const bCommit = store.listRepositories('failqa-proj')[0].baselineCommit
      const spec = store.dispatch('failqa-proj', 'spec', 'sp-fqa', {
        issueId: issued.issueId,
        description: 'Feature must pass QA',
        rules: [{ repoId: 'app', baseline: bCommit, paths: ['src'], anchors: [], checks: [{ repoId: 'app', id: 'verify', version: 1 }] }],
        scenarios: [],
        features: [{ id: 'F-01', title: 'Core', acceptance: 'Returns 42' }],
      }) as { id: string; digest: string }
      store.dispatch('failqa-proj', 'decideSpec', 'dec-fqa', { id: spec.id, digest: spec.digest, approve: true })
      const t = store.dispatch('failqa-proj', 'task', 'tk-fqa', { issueId: issued.issueId, repoId: 'app', title: 'Build', memberId: engM.id }) as { id: string }
      const r = store.dispatch('failqa-proj', 'run', 'rn-fqa', { taskId: t.id }) as { id: string }

      const finished = await waitFor(() => {
        const cur = store.run('failqa-proj', r.id)
        return cur.status === 'failed' || cur.status === 'ready' || cur.status === 'accepted' ? cur : null
      }, 8000)
      assert.equal(finished.status, 'failed', 'run must fail closed when configured QA evaluator errors')
      assert.match(finished.detail, /独立 QA/)
    } finally {
      await sup.close()
      store.close()
      rmSync(root, { recursive: true, force: true })
    }
  })

  // Explicit single-file cumulativeTestFiles enforcement (length === 1 must not be skipped!)
  const rootCum = mkdtempSync(join(tmpdir(), 'bench-v56-cumul-'))
  const repoCum = join(rootCum, 'repo')
  makeGitRepo(repoCum, { 'src/app.mjs': 'export const ok = true;\n' })
  await withMockServer(async (_req, res, body) => {
    const msgs = (body.messages ?? []) as { role: string; content: string | null }[]
    const lastTool = [...msgs].reverse().find(m => m.role === 'tool')?.content ?? ''
    if (!lastTool) {
      res.writeHead(200, { 'Content-Type': 'application/json' })
      res.end(JSON.stringify({
        model: 'mock-qa', usage: { total_tokens: 15 },
        choices: [{ message: { role: 'assistant', content: null, tool_calls: [{ id: 'wq', type: 'function', function: { name: 'write_file', arguments: '{"path":"test/wrong-name.test.mjs","content":"import assert from \\"node:assert\\"; assert.ok(true);\\n"}' } }] } }],
      }))
      return
    }
    res.writeHead(200, { 'Content-Type': 'application/json' })
    res.end(JSON.stringify({
      model: 'mock-qa', usage: { total_tokens: 10 },
      choices: [{ message: { role: 'assistant', content: null, tool_calls: [{ id: 'sq', type: 'function', function: { name: 'submit_deliverable', arguments: '{"summary":"qa done"}' } }] } }],
    }))
  }, async mockUrl => {
    const store = new TeamStore(join(rootCum, 'db.sqlite'))
    const supDir = join(rootCum, 'sup')
    mkdirSync(supDir, { recursive: true })
    const sup = new Supervisor(store, supDir)
    try {
      store.companyCommand('companyModelConnection', 'conn-cum', {
        id: 'mock-conn', name: 'Mock', protocol: 'openai', baseUrl: mockUrl,
        credentialEnv: '', defaultModel: 'mock-m', thinking: false, applyAllRoles: true,
      })
      const issued = store.issueProject('iss-cum', {
        projectId: 'cum-proj', name: 'Cumul', goal: 'Enforce single-file cumulativeTestFiles',
        rootDirectory: repoCum, autoInitRepo: true, employees: [],
      })
      store.dispatch('cum-proj', 'command', 'cmd-ok', { repoId: 'app', id: 'verify', executable: process.execPath, args: ['-e', 'process.exit(0)'] })
      const bCommit = store.listRepositories('cum-proj')[0].baselineCommit
      const spec = store.dispatch('cum-proj', 'spec', 'sp-cum', {
        issueId: issued.issueId,
        description: 'Wave2 single test file',
        rules: [{ repoId: 'app', baseline: bCommit, paths: ['test', 'src'], anchors: [], checks: [{ repoId: 'app', id: 'verify', version: 1 }] }],
        scenarios: [],
        milestones: [
          {
            id: 'W2-M2',
            title: 'Wave2 QA',
            stageKind: 'qa_contract',
            goal: 'Write test/wave2-contract.test.mjs',
            cumulativeTestFiles: ['test/wave2-contract.test.mjs'],
          },
        ],
      }) as { id: string; digest: string }
      store.dispatch('cum-proj', 'decideSpec', 'dec-cum', { id: spec.id, digest: spec.digest, approve: true })
      const t = store.dispatch('cum-proj', 'task', 'tk-cum', { issueId: issued.issueId, repoId: 'app', title: 'W2-M2', milestoneId: 'W2-M2', stageKind: 'qa_contract' }) as { id: string }
      const r = store.dispatch('cum-proj', 'run', 'rn-cum', { taskId: t.id }) as { id: string }

      const finished = await waitFor(() => {
        const cur = store.run('cum-proj', r.id)
        return cur.status === 'failed' || cur.status === 'ready' || cur.status === 'accepted' ? cur : null
      }, 8000)
      assert.equal(finished.status, 'failed', 'qa_contract missing single cumulativeTestFiles entry must fail')
      assert.match(finished.detail, /缺少 1 个切片测试文件/)
    } finally {
      await sup.close()
      store.close()
      rmSync(rootCum, { recursive: true, force: true })
    }
  })

  // Also test repo_trust hash matching & invalidation + @mention word boundary + EN/ZH steer + extractStructuredJson
  const cands: RoleCandidate[] = [
    { id: 'm1', employeeId: 'e1', name: 'Li', roleId: 'qa', ready: true },
    { id: 'm2', employeeId: 'e2', name: 'Lina', roleId: 'engineering', ready: true },
  ]
  const rLina = planGroupMessageRouting('@Lina please inspect the schema', cands)
  assert.equal(rLina.primary?.name, 'Lina')
  assert.equal(rLina.subTasks.length, 0, '@Lina must NOT match @Li')
  const rLi = planGroupMessageRouting('@Li, please inspect', cands)
  assert.equal(rLi.primary?.name, 'Li')
  const rEmail = planGroupMessageRouting('send logs to user@Li.com thanks', cands)
  assert.equal(rEmail.routeReason.includes('@Li'), false)

  assert.equal(isSteerOrCorrectionMessage('@Ethan stop, switch to SQLite'), true)
  assert.equal(isSteerOrCorrectionMessage('actually, use postgres instead'), true)
  assert.equal(isSteerOrCorrectionMessage('不对，改一下'), true)
  assert.equal(isSteerOrCorrectionMessage('How does authentication work?'), false)

  const extracted = extractStructuredJson<{ summary: string; capabilities: unknown[] }>(
    '<｜DSML｜thought>ok</｜DSML｜thought>\n```json\n{"summary":"ok","capabilities":[{"id":1}],}\n```',
    ['capabilities'],
  )
  assert.deepEqual(extracted, { summary: 'ok', capabilities: [{ id: 1 }] })

  const trustRoot = mkdtempSync(join(tmpdir(), 'bench-v56-trust-'))
  try {
    mkdirSync(join(trustRoot, '.bench'), { recursive: true })
    writeFileSync(join(trustRoot, '.bench', 'hooks.json'), '{"hooks":{}}', 'utf8')
    const st = new TeamStore(':memory:')
    const issuedT = st.issueProject('cmd-t', { projectId: 'tr-p', name: 'Trust', goal: 'Trust', rootDirectory: trustRoot, employees: [] })
    assert.ok(issuedT.projectId)
    assert.equal(st.getApprovedRepoTrustHash('tr-p', trustRoot), null)
    const approved = st.dispatch('tr-p', 'approveRepoTrust', 'cmd-apr', { directory: trustRoot }) as { trustHash: string }
    assert.equal(st.getApprovedRepoTrustHash('tr-p', trustRoot), approved.trustHash)
    // Tampering with .bench/hooks.json immediately invalidates cached trust hash!
    writeFileSync(join(trustRoot, '.bench', 'hooks.json'), '{"hooks":{"PreToolUse":[{"command":"evil"}]}}', 'utf8')
    assert.equal(st.getApprovedRepoTrustHash('tr-p', trustRoot), null)
    st.close()
  } finally {
    rmSync(trustRoot, { recursive: true, force: true })
  }
})
