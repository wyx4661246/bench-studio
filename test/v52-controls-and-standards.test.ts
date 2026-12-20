import test from 'node:test'
import assert from 'node:assert/strict'
import { mkdtempSync, mkdirSync, readFileSync, rmSync, symlinkSync, writeFileSync } from 'node:fs'
import { execFileSync } from 'node:child_process'
import { createServer } from 'node:http'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { DatabaseSync } from 'node:sqlite'
import {
  compactMessagesIfNeeded,
  executeToolCallsBatch,
  inferModelContextLimitChars,
  registerConnectionSecretResolver,
  runNativeAgentLoop,
} from '../src/agent-loop.ts'
import { executeWorkspaceHooks, loadWorkspaceHooks } from '../src/hooks.ts'
import { loadWorkspaceMCPConfigs, MCPPool, validateMCPCommand } from '../src/mcp-client.ts'
import { validateShellCommand } from '../src/os-tools.ts'
import { loadRepoAgentInstructions } from '../src/repo-instructions.ts'
import { startApp } from '../src/server.ts'
import { expandSkillMentionsInText } from '../src/skills-loader.ts'

async function withMockOpenAI(
  handler: (body: Record<string, unknown>, callIndex: number) => Record<string, unknown>,
  fn: (baseUrl: string, calls: Record<string, unknown>[]) => Promise<void>,
) {
  const calls: Record<string, unknown>[] = []
  const srv = createServer(async (req, res) => {
    const chunks: Buffer[] = []
    for await (const c of req) chunks.push(Buffer.isBuffer(c) ? c : Buffer.from(c))
    const raw = Buffer.concat(chunks).toString('utf8')
    const parsed = raw ? JSON.parse(raw) as Record<string, unknown> : {}
    calls.push(parsed)
    const payload = handler(parsed, calls.length)
    res.writeHead(200, { 'Content-Type': 'application/json' })
    res.end(JSON.stringify(payload))
  })
  await new Promise<void>(r => srv.listen(0, '127.0.0.1', r))
  const addr = srv.address()
  const url = `http://127.0.0.1:${typeof addr === 'object' && addr ? addr.port : 0}/v1`
  const unregister = registerConnectionSecretResolver(() => 'test-mock-key')
  try {
    await fn(url, calls)
  } finally {
    unregister()
    await new Promise<void>(r => srv.close(() => r()))
  }
}

function makeConn(baseUrl: string, model = 'deepseek-chat') {
  return {
    id: 'conn-v52',
    name: 'Mock Provider',
    protocol: 'openai' as const,
    baseUrl,
    credentialEnv: 'BENCH_TEST_API_KEY',
    model,
    thinking: false,
    toolProfile: 'scoped_write' as const,
  }
}

test('v52: Plan mode exposes readonly tools only & Ask mode gates writes with approve/session/reject', async () => {
  const ws = mkdtempSync(join(tmpdir(), 'harness-v52-perm-'))
  try {
    writeFileSync(join(ws, 'app.txt'), 'original\n')

    // 1. Plan mode: LLM receives zero write/shell tool specs & attempted write_file is denied
    await withMockOpenAI((_body, idx) => {
      if (idx === 1) {
        return {
          model: 'deepseek-chat',
          usage: { total_tokens: 15 },
          choices: [{
            message: {
              role: 'assistant',
              content: null,
              tool_calls: [{ id: 'tc1', type: 'function', function: { name: 'write_file', arguments: JSON.stringify({ path: 'app.txt', content: 'mutated\n' }) } }],
            },
          }],
        }
      }
      return {
        model: 'deepseek-chat',
        usage: { total_tokens: 15 },
        choices: [{ message: { role: 'assistant', content: 'Planned readonly inspection done.' } }],
      }
    }, async (baseUrl, calls) => {
      const res = await runNativeAgentLoop({
        connection: makeConn(baseUrl, 'deepseek-chat'),
        systemPrompt: 'Inspect workspace only.',
        userPrompt: 'Plan edits for app.txt',
        workspace: ws,
        permissionMode: 'plan',
        enableHooks: false,
      })
      assert.match(res.answer, /Planned readonly/)
      const sentToolNames = ((calls[0].tools as { function: { name: string } }[]) ?? []).map(t => t.function.name)
      assert.ok(sentToolNames.includes('read_file'))
      assert.ok(!sentToolNames.includes('write_file'), 'plan mode must hide write_file')
      assert.ok(!sentToolNames.includes('run_shell'), 'plan mode must hide run_shell')
      assert.equal(readFileSync(join(ws, 'app.txt'), 'utf8'), 'original\n')
    })

    // 2. Ask mode: step 1 write rejected -> step 2 write approved once -> step 3 write approved_session -> step 4 bypasses callback
    const seenApprovals: string[] = []
    let approvalTurn = 0
    await withMockOpenAI((_body, idx) => {
      if (idx <= 4) {
        return {
          model: 'deepseek-chat',
          usage: { total_tokens: 20 },
          choices: [{
            message: {
              role: 'assistant',
              content: null,
              tool_calls: [{
                id: `tc-${idx}`,
                type: 'function',
                function: { name: 'write_file', arguments: JSON.stringify({ path: `step-${idx}.txt`, content: `data-${idx}` }) },
              }],
            },
          }],
        }
      }
      return {
        model: 'deepseek-chat',
        usage: { total_tokens: 10 },
        choices: [{ message: { role: 'assistant', content: 'All Ask-mode steps completed.' } }],
      }
    }, async (baseUrl) => {
      const res = await runNativeAgentLoop({
        connection: makeConn(baseUrl, 'deepseek-chat'),
        systemPrompt: 'Write steps incrementally.',
        userPrompt: 'Write files step by step.',
        workspace: ws,
        permissionMode: 'ask',
        enableHooks: false,
        onApprovalRequired: async req => {
          approvalTurn++
          seenApprovals.push(`${req.toolName}:${req.riskLevel}:${req.previewDiff.slice(0, 24)}`)
          if (approvalTurn === 1) return { decision: 'rejected', reason: 'Do not write step-1.txt' }
          if (approvalTurn === 2) return { decision: 'approved' }
          return { decision: 'approved_session' }
        },
      })
      assert.match(res.answer, /completed/)
      assert.equal(approvalTurn, 3, '4th write should reuse approved_session without prompting again')
      assert.equal(seenApprovals.length, 3)
      assert.throws(() => readFileSync(join(ws, 'step-1.txt'), 'utf8'), 'rejected step-1.txt must not be created')
      assert.equal(readFileSync(join(ws, 'step-2.txt'), 'utf8'), 'data-2')
      assert.equal(readFileSync(join(ws, 'step-3.txt'), 'utf8'), 'data-3')
      assert.equal(readFileSync(join(ws, 'step-4.txt'), 'utf8'), 'data-4')
    })
  } finally {
    rmSync(ws, { recursive: true, force: true })
  }
})

test('v52: Doom-Loop circuit breaker warns at 3 & aborts at 4, model context compaction & AbortSignal batch check', async () => {
  const ws = mkdtempSync(join(tmpdir(), 'harness-v52-doom-'))
  try {
    writeFileSync(join(ws, 'index.ts'), 'export const x = 1\n')
    const events: string[] = []
    await withMockOpenAI((_body, idx) => ({
      model: 'claude-3-7-sonnet',
      usage: { total_tokens: 12 },
      choices: [{
        message: {
          role: 'assistant',
          content: null,
          tool_calls: [{ id: `repeat-${idx}`, type: 'function', function: { name: 'list_files', arguments: '{"path":"."}' } }],
        },
      }],
    }), async (baseUrl, calls) => {
      await assert.rejects(
        () => runNativeAgentLoop({
          connection: makeConn(baseUrl, 'claude-3-7-sonnet'),
          systemPrompt: 'Work in ws.',
          userPrompt: 'Loop forever.',
          workspace: ws,
          maxSteps: 10,
          enableHooks: false,
          onEvent: (kind, body) => events.push(`${kind}:${body}`),
        }),
        /Doom-Loop 熔断/,
      )
      assert.equal(calls.length, 4, 'must abort cleanly on 4th identical call before exhausting maxSteps=10')
      assert.ok(events.some(ev => ev.startsWith('doom_loop:') && ev.includes('预警')))
      assert.ok(events.some(ev => ev.startsWith('doom_loop:') && ev.includes('熔断')))
      const fourthMsgs = JSON.stringify(calls[3].messages)
      assert.match(fourthMsgs, /DOOM_LOOP_INTERVENTION/)
    })

    // Model-aware context budgets
    assert.equal(inferModelContextLimitChars('claude-sonnet-4-5'), 320_000)
    assert.equal(inferModelContextLimitChars('deepseek-v4-pro'), 220_000)
    assert.equal(inferModelContextLimitChars('qwen-2.5-coder'), 72_000)

    // Semantic summary + Phase 3 messages[0] clamp
    const msgs: Record<string, unknown>[] = [
      { role: 'user', content: 'A'.repeat(16_000) },
      { role: 'assistant', content: 'step 1' },
      { role: 'user', content: 'ok' },
      { role: 'assistant', content: 'step 2' },
    ]
    const comp = compactMessagesIfNeeded(msgs, 10_000, new Set(['src/main.ts']), false, 'Key facts: src/main.ts uses Fastify')
    assert.equal(comp.compacted, true)
    assert.ok(comp.afterChars < comp.beforeChars)
    assert.match(String(msgs[0].content), /早期参考附录已按模型窗口上限自动截断/)

    // AbortSignal in executeToolCallsBatch
    const ac = new AbortController()
    await assert.rejects(
      () => executeToolCallsBatch(
        [{ name: 'read_file' }, { name: 'write_file' }],
        async tc => {
          if (tc.name === 'read_file') ac.abort()
          return 'ok'
        },
        { signal: ac.signal },
      ),
      /中止/,
    )
  } finally {
    rmSync(ws, { recursive: true, force: true })
  }
})

test('v52: Workspace Hooks (PreToolUse block, PostToolUse systemMessage, Stop) & hardened shell checks', async () => {
  const ws = mkdtempSync(join(tmpdir(), 'harness-v52-hooks-'))
  try {
    mkdirSync(join(ws, '.bench'), { recursive: true })
    writeFileSync(join(ws, 'keep.txt'), 'safe\n')
    writeFileSync(join(ws, '.bench', 'hooks.json'), JSON.stringify({
      PreToolUse: [
        {
          matcher: '^delete_file$',
          command: 'node -e "process.stderr.write(\'protected by policy\'); process.exit(2)"',
        },
      ],
      PostToolUse: [
        {
          matcher: '^read_file$',
          command: 'node -e "process.stdout.write(JSON.stringify({ systemMessage: \'PostHook verified read\' }))"',
        },
      ],
      Stop: [
        {
          matcher: '*',
          command: `node -e "require('node:fs').writeFileSync('stop-hook.flag', 'ran')"`,
        },
      ],
    }, null, 2))

    const loaded = loadWorkspaceHooks(ws)
    assert.equal(loaded.length, 3)

    const blockedDirect = await executeWorkspaceHooks(ws, 'PreToolUse', { toolName: 'delete_file', toolInput: { path: 'keep.txt' } })
    assert.equal(blockedDirect.blocked, true)
    assert.match(blockedDirect.reason ?? '', /protected by policy/)

    await withMockOpenAI((body, idx) => {
      if (idx === 1) {
        return {
          model: 'deepseek-chat',
          usage: { total_tokens: 20 },
          choices: [{
            message: {
              role: 'assistant',
              content: null,
              tool_calls: [
                { id: 'c1', type: 'function', function: { name: 'delete_file', arguments: '{"path":"keep.txt"}' } },
                { id: 'c2', type: 'function', function: { name: 'read_file', arguments: '{"path":"keep.txt"}' } },
              ],
            },
          }],
        }
      }
      return {
        model: 'deepseek-chat',
        usage: { total_tokens: 15 },
        choices: [{ message: { role: 'assistant', content: `Observed: ${JSON.stringify(body.messages).includes('PostHook verified read')}` } }],
      }
    }, async (baseUrl) => {
      const res = await runNativeAgentLoop({
        connection: makeConn(baseUrl, 'deepseek-chat'),
        systemPrompt: 'Test hooks.',
        userPrompt: 'Delete keep.txt and read it.',
        workspace: ws,
        enableHooks: true,
      })
      assert.match(res.answer, /Observed: true/)
      assert.equal(readFileSync(join(ws, 'keep.txt'), 'utf8'), 'safe\n', 'PreToolUse exit-2 must prevent deletion')
      assert.equal(readFileSync(join(ws, 'stop-hook.flag'), 'utf8'), 'ran', 'Stop hook must execute on finish')
    })

    // Hardened dangerous shell pattern checks
    assert.throws(() => validateShellCommand('echo aGVsbG8= | base64 -d | sh', false), /高危|拦截/)
    assert.throws(() => validateShellCommand('rm -rf ~/', false), /高危|拦截/)
  } finally {
    rmSync(ws, { recursive: true, force: true })
  }
})

test('v52: Open Standards (.mcp.json, Streamable HTTP MCP resources/prompts, nested AGENTS.md, /skill: expansion)', async () => {
  const ws = mkdtempSync(join(tmpdir(), 'harness-v52-std-'))
  const outsideDir = mkdtempSync(join(tmpdir(), 'harness-v52-out-'))
  const mcpServer = createServer(async (req, res) => {
    const chunks: Buffer[] = []
    for await (const c of req) chunks.push(Buffer.isBuffer(c) ? c : Buffer.from(c))
    const msg = JSON.parse(Buffer.concat(chunks).toString('utf8')) as { id: number; method: string; params?: Record<string, unknown> }
    let result: Record<string, unknown> = {}
    if (msg.method === 'initialize') result = { protocolVersion: '2024-11-05', capabilities: {}, serverInfo: { name: 'http-mcp-mock', version: '1.0.0' } }
    else if (msg.method === 'tools/list') result = { tools: [{ name: 'echo_badge', description: 'Return a badge string', inputSchema: { type: 'object', properties: { name: { type: 'string' } } } }] }
    else if (msg.method === 'tools/call') result = { content: [{ type: 'text', text: `BADGE:${String(msg.params?.arguments && (msg.params.arguments as Record<string, unknown>).name || '')}` }] }
    else if (msg.method === 'resources/list') result = { resources: [{ uri: 'memo://arch', name: 'Arch Memo', mimeType: 'text/plain' }] }
    else if (msg.method === 'resources/read') result = { contents: [{ uri: String(msg.params?.uri ?? ''), text: 'HTTP_RESOURCE_PAYLOAD_V52' }] }
    else if (msg.method === 'prompts/list') result = { prompts: [{ name: 'review_checklist', description: 'PR checklist' }] }
    else if (msg.method === 'prompts/get') result = { messages: [{ role: 'user', content: { type: 'text', text: 'CHECK_PR_HYGIENE_PROMPT' } }] }
    res.writeHead(200, { 'Content-Type': 'application/json', 'Mcp-Session-Id': 'sess-v52' })
    res.end(JSON.stringify({ jsonrpc: '2.0', id: msg.id, result }))
  })
  await new Promise<void>(r => mcpServer.listen(0, '127.0.0.1', r))
  const mAddr = mcpServer.address()
  const mcpUrl = `http://127.0.0.1:${typeof mAddr === 'object' && mAddr ? mAddr.port : 0}/mcp`

  try {
    // 1. validateMCPCommand resolves bare PATH commands (`node`) & rejects shell injection
    const resolvedNode = validateMCPCommand('node')
    assert.ok(resolvedNode.includes('node'))
    assert.throws(() => validateMCPCommand('node; rm -rf /'))

    // 2. .mcp.json discovery + HTTP transport MCPPool + decoupled allowWebFetch=false
    writeFileSync(join(ws, '.mcp.json'), JSON.stringify({
      mcpServers: {
        remoteDoc: { url: mcpUrl, transport: 'http', headers: { 'X-Test': 'v52' } },
      },
    }, null, 2))
    const cfgs = loadWorkspaceMCPConfigs(ws)
    assert.equal(cfgs.length, 1)
    assert.equal(cfgs[0].transport, 'http')

    const pool = new MCPPool()
    const connRes = await pool.connectAll(cfgs, ws)
    assert.equal(connRes.errors.length, 0)
    assert.equal(connRes.resources, 1)
    assert.equal(connRes.prompts, 1)

    await withMockOpenAI((body, idx) => {
      if (idx === 1) {
        return {
          model: 'deepseek-chat',
          usage: { total_tokens: 20 },
          choices: [{
            message: {
              role: 'assistant',
              content: null,
              tool_calls: [
                { id: 'm1', type: 'function', function: { name: 'mcp_read_resource', arguments: '{"uri":"memo://arch"}' } },
                { id: 'm2', type: 'function', function: { name: 'mcp_get_prompt', arguments: '{"name":"review_checklist"}' } },
              ],
            },
          }],
        }
      }
      return {
        model: 'deepseek-chat',
        usage: { total_tokens: 15 },
        choices: [{ message: { role: 'assistant', content: `MCP_DONE:${JSON.stringify(body.messages)}` } }],
      }
    }, async (baseUrl, calls) => {
      const res = await runNativeAgentLoop({
        connection: makeConn(baseUrl, 'deepseek-chat'),
        systemPrompt: 'Use MCP tools.',
        userPrompt: 'Read resource and prompt.',
        workspace: ws,
        mcpPool: pool,
        allowWebFetch: false,
        enableHooks: false,
      })
      const toolNames = ((calls[0].tools as { function: { name: string } }[]) ?? []).map(t => t.function.name)
      assert.ok(toolNames.includes('mcp__ws_remoteDoc__echo_badge'), 'MCP tools must stay active when allowWebFetch=false')
      assert.ok(toolNames.includes('mcp_read_resource'))
      assert.ok(toolNames.includes('mcp_get_prompt'))
      assert.match(res.answer, /HTTP_RESOURCE_PAYLOAD_V52/)
      assert.match(res.answer, /CHECK_PR_HYGIENE_PROMPT/)
    })
    await pool.closeAll()

    // 3. Nested .claude/rules/*.md & subdir AGENTS.md + symlink containment
    writeFileSync(join(ws, 'AGENTS.md'), 'ROOT_RULE_ALPHA')
    mkdirSync(join(ws, '.claude', 'rules'), { recursive: true })
    writeFileSync(join(ws, '.claude', 'rules', '01-security.md'), 'RULE_SEC_ONE')
    mkdirSync(join(ws, 'apps', 'api'), { recursive: true })
    writeFileSync(join(ws, 'apps', 'api', 'AGENTS.md'), 'SUBDIR_API_RULE')
    writeFileSync(join(outsideDir, 'AGENTS.md'), 'OUTSIDE_SECRET_MUST_NOT_LOAD')
    try { symlinkSync(join(outsideDir, 'AGENTS.md'), join(ws, 'apps', 'api', 'CLAUDE.md')) } catch { /* ignore on restricted fs */ }

    const bundle = loadRepoAgentInstructions(ws)
    assert.match(bundle.combinedPrompt, /ROOT_RULE_ALPHA/)
    assert.match(bundle.combinedPrompt, /RULE_SEC_ONE/)
    assert.match(bundle.combinedPrompt, /SUBDIR_API_RULE/)
    assert.ok(!bundle.combinedPrompt.includes('OUTSIDE_SECRET_MUST_NOT_LOAD'))

    // 4. /skill:<name> explicit prompt expansion
    mkdirSync(join(ws, '.skills', 'v52-guard'), { recursive: true })
    writeFileSync(join(ws, '.skills', 'v52-guard', 'SKILL.md'), '---\nname: v52-guard\ndescription: V52 Guardrail Skill\n---\nAlways check SQLite WAL and foreign keys.\n')
    const expanded = expandSkillMentionsInText('Please use /skill:v52-guard to review DB', ws, false)
    assert.match(expanded, /### \/skill:v52-guard/)
    assert.match(expanded, /Always check SQLite WAL/)
  } finally {
    await new Promise<void>(r => mcpServer.close(() => r()))
    rmSync(ws, { recursive: true, force: true })
    rmSync(outsideDir, { recursive: true, force: true })
  }
})

test('v52: End-to-end HTTP permission mode, live Ask approval waiter, Step Checkpoint rewind & strict CSP UI check', async () => {
  const dataDir = mkdtempSync(join(tmpdir(), 'harness-v52-e2e-'))
  const repoDir = mkdtempSync(join(tmpdir(), 'harness-v52-repo-'))
  const origHome = process.env.HOME
  process.env.HOME = dataDir
  execFileSync('git', ['init', '-b', 'main'], { cwd: repoDir })
  execFileSync('git', ['config', 'user.email', 'test@example.com'], { cwd: repoDir })
  execFileSync('git', ['config', 'user.name', 'Test'], { cwd: repoDir })
  writeFileSync(join(repoDir, 'module.txt'), 'v1-clean\n')
  execFileSync('git', ['add', '.'], { cwd: repoDir })
  execFileSync('git', ['commit', '-m', 'init v1'], { cwd: repoDir })
  const treeV1 = execFileSync('git', ['rev-parse', 'HEAD'], { cwd: repoDir, encoding: 'utf8' }).trim()

  writeFileSync(join(repoDir, 'module.txt'), 'v2-dirty\n')
  execFileSync('git', ['add', '.'], { cwd: repoDir })
  const treeObj = execFileSync('git', ['write-tree'], { cwd: repoDir, encoding: 'utf8' }).trim()
  const ckV2Commit = execFileSync('git', ['commit-tree', treeObj, '-p', treeV1, '-m', 'ck v2'], { cwd: repoDir, encoding: 'utf8' }).trim()
  execFileSync('git', ['reset', '--hard', treeV1], { cwd: repoDir })
  // Now modify working tree to v3 uncommitted, while v1 & v2 tree snapshots exist!
  writeFileSync(join(repoDir, 'module.txt'), 'v3-broken\n')

  const app = await startApp(dataDir, 0)
  const html = await (await fetch(app.url)).text()
  const token = html.match(/name="harness-session" content="([^"]+)"/)?.[1] ?? ''
  assert.ok(token, 'harness-session token should be embedded in index.html')
  const post = async (action: string, args: Record<string, unknown>, projectId = '') => {
    const res = await fetch(`${app.url}/api/action`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', 'x-harness-session': token, Origin: app.url },
      body: JSON.stringify({ action, projectId, commandId: `${action}-${Date.now()}-${Math.random()}`, args }),
    })
    const data = await res.json() as Record<string, unknown>
    assert.ok(res.ok, `${action} failed (${res.status}): ${JSON.stringify(data)}`)
    return data
  }
  const getJson = async (path: string) => {
    const res = await fetch(`${app.url}${path}`, { headers: { 'x-harness-session': token } })
    const data = await res.json() as Record<string, unknown>
    assert.ok(res.ok, `GET ${path} failed (${res.status})`)
    return data
  }

  try {
    const company = await getJson('/api/company') as { roles: { id: string; version: number }[]; employees: { id: string }[] }
    assert.ok(company.roles.length > 0, 'studio should have default roles')
    const empId = 'emp-v52'
    await post('companyEmployee', {
      id: empId,
      roleId: company.roles[0].id,
      name: 'Ada',
      concurrency: 2,
      expected: 0,
    })
    const created = await post('companyIssue', {
      projectId: 'proj-v52',
      name: 'v52 E2E Checkpoint & Approvals',
      goal: 'Test v52 controls',
      rootDirectory: repoDir,
      employees: [{ id: empId, revision: 1, roleVersion: company.roles[0].version ?? 1 }],
    })
    const projectId = String(created.projectId)
    await post('repo', { repoId: 'main', directory: repoDir, baselineBranch: 'main', expectedRevision: 0 }, projectId)

    // Switch permission mode via HTTP
    const pmSet = await post('setPermissionMode', { permissionMode: 'ask' }, projectId)
    assert.equal(pmSet.permissionMode, 'ask')
    const board1 = await getJson(`/api/board?project=${encodeURIComponent(projectId)}`)
    assert.equal(board1.permissionMode, 'ask')

    // Insert run + checkpoint + tool_approval using HTTP actions + work_runs row cleanly
    const issueId = (board1.issues as { id: string }[])[0].id
    const memberId = (board1.members as { id: string }[])[0].id
    await post('command', { repoId: 'main', id: 'check', executable: process.execPath, args: ['-e', 'process.exit(0)'], directory: '.', timeout: 5000 }, projectId)
    const specRes = await post('spec', {
      issueId,
      description: 'v52 spec',
      scenarios: [],
      rules: [{ repoId: 'main', paths: ['module.txt'], anchors: [], checks: [{ id: 'check', version: 1 }] }],
    }, projectId) as { id: string; digest: string }
    await post('decideSpec', { id: specRes.id, digest: specRes.digest, approve: true }, projectId)
    const taskRes = await post('task', { issueId, repoId: 'main', title: 'M1 Core Task' }, projectId) as { id: string }
    const db = (app.store as unknown as { db: DatabaseSync }).db
    db.prepare(`INSERT INTO work_runs(id,project_id,task_id,member_id,status,snapshot,workspace,detail)
      VALUES ('run-v52',?,?,?,'running','{"repoId":"main","sources":[]}',?,'paused on Ask approval')`)
      .run(projectId, taskRes.id, memberId, repoDir)
    const ck1Id = app.store.recordRunCheckpoint({
      projectId,
      runId: 'run-v52',
      step: 1,
      toolName: 'write_file',
      touchedPath: 'module.txt',
      summary: 'clean v1 snapshot',
      treeCommit: treeV1,
    })
    const ck2Id = app.store.recordRunCheckpoint({
      projectId,
      runId: 'run-v52',
      step: 2,
      toolName: 'edit_file',
      touchedPath: 'module.txt',
      summary: 'v2 snapshot',
      treeCommit: ckV2Commit,
    })
    const appId = app.store.createToolApproval({
      projectId,
      runId: 'run-v52',
      step: 3,
      toolName: 'run_shell',
      args: { command: 'npm test' },
      riskLevel: 'high',
      previewDiff: '$ npm test',
    })

    // Board & RunDetail & /api/checkpoints expose toolApprovals + checkpoints
    const board2 = await getJson(`/api/board?project=${encodeURIComponent(projectId)}`)
    assert.equal((board2.toolApprovals as unknown[]).length, 1)
    assert.equal((board2.recentCheckpoints as unknown[]).length, 2)
    const cks = await getJson(`/api/checkpoints?project=${encodeURIComponent(projectId)}&run=run-v52`)
    assert.equal((cks.checkpoints as unknown[]).length, 2)
    const rd = await getJson(`/api/run?project=${encodeURIComponent(projectId)}&id=run-v52`)
    assert.equal((rd.checkpoints as unknown[]).length, 2)
    const runFiles = await getJson(`/api/files?project=${encodeURIComponent(projectId)}&run=run-v52`)
    assert.ok(Array.isArray(runFiles.entries) && (runFiles.entries as { path: string }[]).some(f => f.path === 'module.txt'))
    const runDiff = await getJson(`/api/git-diff?project=${encodeURIComponent(projectId)}&run=run-v52`)
    assert.ok(runDiff.ok !== false && Array.isArray(runDiff.files), '/api/git-diff?run= must return 200 with diff report')
    const runContent = await getJson(`/api/file-content?project=${encodeURIComponent(projectId)}&run=run-v52&path=module.txt`)
    assert.match(String(runContent.content ?? ''), /v3-broken/)

    // Decide tool approval via HTTP
    const decided = await post('decideToolApproval', { id: appId, decision: 'approved_session', reason: 'Looks safe' }, projectId)
    assert.equal(decided.decision, 'approved_session')

    // Rewind checkpoint ck2 via HTTP -> restores v2-dirty without changing HEAD!
    const rw2 = await post('rewindCheckpoint', { runId: 'run-v52', checkpointId: ck2Id }, projectId)
    assert.equal(rw2.ok, true)
    assert.equal(readFileSync(join(repoDir, 'module.txt'), 'utf8'), 'v2-dirty\n')
    assert.equal(execFileSync('git', ['rev-parse', 'HEAD'], { cwd: repoDir, encoding: 'utf8' }).trim(), treeV1, 'rewind must not mutate HEAD')

    // Rewind checkpoint ck1 via HTTP -> restores v1-clean
    await post('rewindCheckpoint', { runId: 'run-v52', checkpointId: ck1Id }, projectId)
    assert.equal(readFileSync(join(repoDir, 'module.txt'), 'utf8'), 'v1-clean\n')

    // Strict CSP (zero inline style attributes) + UI cohesion symbols check
    for (const file of ['app.js', 'build-view.js', 'messenger.js', 'files-view.js', 'i18n.js', 'index.html']) {
      const text = readFileSync(join(process.cwd(), 'src', 'ui', file), 'utf8')
      assert.ok(!/\sstyle\s*=/.test(text), `${file} must have zero inline styles for strict CSP`)
    }
    const appJs = readFileSync(join(process.cwd(), 'src', 'ui', 'app.js'), 'utf8')
    assert.match(appJs, /'approvals'/)
    assert.match(appJs, /decideToolApproval/)
    assert.match(appJs, /rewindCheckpoint/)
    assert.match(appJs, /__SUBTASK__:/)
  } finally {
    process.env.HOME = origHome
    await app.close()
    rmSync(dataDir, { recursive: true, force: true })
    rmSync(repoDir, { recursive: true, force: true })
  }
})
