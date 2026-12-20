import assert from 'node:assert/strict'
import { execFileSync } from 'node:child_process'
import { existsSync, mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs'
import { createServer } from 'node:http'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import test from 'node:test'
import { BUILTIN_TOOL_NAMES, PARALLEL_READONLY_TOOLS, runNativeAgentLoop } from '../src/agent-loop.ts'
import type { StreamDelta } from '../src/agent-loop.ts'
import { detectProjectStack, runPostEditDiagnostics } from '../src/brownfield.ts'
import { detectHostOSInfo } from '../src/os-tools.ts'
import { DatabaseSync } from 'node:sqlite'
import { startApp } from '../src/server.ts'

function git(cwd: string, ...args: string[]): string {
  return execFileSync('git', ['-C', cwd, ...args], {
    encoding: 'utf8',
    env: { ...process.env, GIT_OPTIONAL_LOCKS: '0' },
  }).trim()
}

function extractToken(html: string): string {
  const m = html.match(/name="harness-session" content="([^"]+)"/)
  assert.ok(m?.[1], 'expected harness-session meta token')
  return m[1]
}

test('v51: tool registry single source of truth & PARALLEL_READONLY_TOOLS uses real registered tool names', () => {
  const toolSet = new Set(BUILTIN_TOOL_NAMES)
  assert.ok(PARALLEL_READONLY_TOOLS.has('list_files'), 'PARALLEL_READONLY_TOOLS must include list_files')
  assert.ok(PARALLEL_READONLY_TOOLS.has('grep_search'), 'PARALLEL_READONLY_TOOLS must include grep_search')
  assert.equal(PARALLEL_READONLY_TOOLS.has('list_dir'), false, 'phantom tool list_dir must not remain')
  assert.equal(PARALLEL_READONLY_TOOLS.has('search_text'), false, 'phantom tool search_text must not remain')
  for (const ro of PARALLEL_READONLY_TOOLS) {
    assert.ok(toolSet.has(ro), `PARALLEL_READONLY_TOOLS entry "${ro}" must exist in BUILTIN_TOOL_NAMES`)
  }
  const osInfo = detectHostOSInfo(true)
  assert.deepEqual(osInfo.builtinTools, BUILTIN_TOOL_NAMES)
})

test('v51: surgical edit_file (window + replace_all + fuzzy indent), atomic apply_patch & post-edit diagnostics', async () => {
  const ws = mkdtempSync(join(tmpdir(), 'bench-v51-edit-'))
  try {
    mkdirSync(join(ws, 'src'), { recursive: true })
    writeFileSync(
      join(ws, 'src', 'app.mjs'),
      [
        'export function alpha() {',
        '  const x = 1',
        '  return x',
        '}',
        '',
        'export function beta() {',
        '  const x = 1',
        '  return x + 10',
        '}',
        '',
      ].join('\n'),
    )
    writeFileSync(
      join(ws, 'src', 'broken.ts'),
      'export const ok: number = 42\nexport function broken( { return 1 }\n',
    )
    const badTs = runPostEditDiagnostics(ws, 'src/broken.ts')
    if (badTs.checked) {
      assert.equal(badTs.ok, false, 'broken TS syntax should fail post-edit diagnostics')
    }
    writeFileSync(join(ws, 'src', 'clean.ts'), 'export function add(a: number, b: number): number { return a + b }\n')
    const okTs = runPostEditDiagnostics(ws, 'src/clean.ts')
    if (okTs.checked) {
      assert.equal(okTs.ok, true)
    }

    let stepNum = 0
    const toolLog: { name: string; out: string }[] = []
    const stub = createServer((req, res) => {
      let body = ''
      req.on('data', c => { body += c })
      req.on('end', () => {
        stepNum++
        res.setHeader('Content-Type', 'application/json')
        const parsedBody = JSON.parse(body) as { messages?: { role?: string; content?: string }[] }
        for (const m of parsedBody.messages ?? []) {
          if (m.role === 'tool' && typeof m.content === 'string') {
            toolLog.push({ name: `step-${stepNum}`, out: m.content })
          }
        }
        const replyTools = (calls: { id: string; name: string; args: Record<string, unknown> }[]) =>
          res.end(JSON.stringify({
            id: `r-${stepNum}`,
            model: 'deepseek-chat',
            usage: { prompt_tokens: 100, completion_tokens: 30, total_tokens: 130 },
            choices: [{
              finish_reason: 'tool_calls',
              message: {
                role: 'assistant',
                content: '',
                tool_calls: calls.map(c => ({ id: c.id, type: 'function', function: { name: c.name, arguments: JSON.stringify(c.args) } })),
              },
            }],
          }))

        if (stepNum === 1) {
          // 1) Windowed edit_file targeting ONLY beta() duplicate line + 2) fuzzy indent edit
          return replyTools([
            {
              id: 'e1',
              name: 'edit_file',
              args: { path: 'src/app.mjs', start_line: 6, end_line: 9, old_text: 'const x = 1', new_text: 'const x = 99' },
            },
          ])
        }
        if (stepNum === 2) {
          // 3) Fuzzy-indent edit with unindented snippet against 2-space file + 4) failing atomic apply_patch rollback check
          return replyTools([
            {
              id: 'e2',
              name: 'edit_file',
              args: { path: 'src/app.mjs', old_text: 'const x = 1\nreturn x', new_text: 'const x = 2\nreturn x * 2' },
            },
            {
              id: 'p_fail',
              name: 'apply_patch',
              args: {
                path: 'src/app.mjs',
                hunks: [
                  { old_text: 'export function alpha()', new_text: 'export function alphaShouldRollback()' },
                  { old_text: 'NON_EXISTENT_HUNK_BLOCK', new_text: 'boom' },
                ],
              },
            },
          ])
        }
        if (stepNum === 3) {
          // 5) Write intentionally broken .mjs so diagnostics catches SyntaxError immediately, then fix with atomic apply_patch
          return replyTools([
            { id: 'w_bad', name: 'write_file', args: { path: 'src/synth.mjs', content: 'export const x = (\n' } },
          ])
        }
        if (stepNum === 4) {
          return replyTools([
            {
              id: 'p_ok',
              name: 'apply_patch',
              args: {
                path: 'src/app.mjs',
                hunks: [
                  { old_text: 'export function alpha()', new_text: 'export function alphaPatched()' },
                  { old_text: 'export function beta()', new_text: 'export function betaPatched()' },
                ],
              },
            },
            {
              id: 'w_fix',
              name: 'write_file',
              args: { path: 'src/synth.mjs', content: 'export const x = 7\n' },
            },
          ])
        }
        res.end(JSON.stringify({
          id: 'r-done',
          model: 'deepseek-chat',
          choices: [{ finish_reason: 'stop', message: { role: 'assistant', content: 'Verified surgical edits & diagnostics.' } }],
        }))
      })
    })
    await new Promise<void>(r => stub.listen(0, '127.0.0.1', () => r()))
    const addr = stub.address()
    assert.ok(addr && typeof addr === 'object')
    try {
      const res = await runNativeAgentLoop({
        connection: {
          id: 'c-v51',
          name: 'Stub',
          protocol: 'openai',
          baseUrl: `http://127.0.0.1:${addr.port}/v1`,
          credentialEnv: '',
          model: 'deepseek-chat',
          thinking: false,
          toolProfile: 'scoped_write',
        },
        systemPrompt: 'Edit files.',
        userPrompt: 'Apply surgical patches.',
        workspace: ws,
      })
      assert.equal(res.answer, 'Verified surgical edits & diagnostics.')
      const finalApp = readFileSync(join(ws, 'src', 'app.mjs'), 'utf8')
      assert.ok(finalApp.includes('export function alphaPatched()'))
      assert.ok(finalApp.includes('const x = 2\n  return x * 2'), `expected indented fuzzy match in alpha: ${finalApp}`)
      assert.ok(finalApp.includes('export function betaPatched()'))
      assert.ok(finalApp.includes('const x = 99'), `expected windowed replace in beta: ${finalApp}`)
      assert.equal(finalApp.includes('alphaShouldRollback'), false, 'failed multi-hunk apply_patch must roll back hunk 1')
      assert.ok(toolLog.some(t => t.out.includes('node --check') && t.out.includes('"ok":false')), 'write_file must surface immediate syntax diagnostics error')
      assert.ok(toolLog.some(t => t.out.includes('apply_patch 原子中止')), 'apply_patch error must explain atomic abort')
    } finally {
      await new Promise<void>(r => stub.close(() => r()))
    }
  } finally {
    rmSync(ws, { recursive: true, force: true })
  }
})

test('v51: Anthropic SSE streaming, extended thinking echo, prompt caching (cache_control) & shell delta streaming', async () => {
  const ws = mkdtempSync(join(tmpdir(), 'bench-v51-anthropic-'))
  writeFileSync(join(ws, 'hello.txt'), 'world')
  const capturedRequests: Record<string, unknown>[] = []
  let turn = 0

  const stub = createServer((req, res) => {
    let body = ''
    req.on('data', c => { body += c })
    req.on('end', () => {
      turn++
      capturedRequests.push(JSON.parse(body))
      res.writeHead(200, {
        'Content-Type': 'text/event-stream',
        'request-id': `req_anth_${turn}`,
      })
      const sendEvt = (event: string, data: Record<string, unknown>) => {
        res.write(`event: ${event}\ndata: ${JSON.stringify(data)}\n\n`)
      }
      if (turn === 1) {
        sendEvt('message_start', {
          type: 'message_start',
          message: { id: 'msg_1', model: 'claude-sonnet-4-20250514', usage: { input_tokens: 1000, cache_read_input_tokens: 800, cache_creation_input_tokens: 200 } },
        })
        sendEvt('content_block_start', { type: 'content_block_start', index: 0, content_block: { type: 'thinking', thinking: '' } })
        sendEvt('content_block_delta', { type: 'content_block_delta', index: 0, delta: { type: 'thinking_delta', thinking: 'Checking workspace stream ' } })
        sendEvt('content_block_delta', { type: 'content_block_delta', index: 0, delta: { type: 'signature_delta', signature: 'sig_abc123' } })
        sendEvt('content_block_stop', { type: 'content_block_stop', index: 0 })
        sendEvt('content_block_start', { type: 'content_block_start', index: 1, content_block: { type: 'tool_use', id: 'tu_shell_1', name: 'run_shell', input: {} } })
        sendEvt('content_block_delta', {
          type: 'content_block_delta',
          index: 1,
          delta: { type: 'input_json_delta', partial_json: JSON.stringify({ command: 'printf "line1\\n"; sleep 0.05; printf "line2\\n"' }) },
        })
        sendEvt('content_block_stop', { type: 'content_block_stop', index: 1 })
        sendEvt('message_delta', { type: 'message_delta', delta: { stop_reason: 'tool_use' }, usage: { output_tokens: 55 } })
        res.end()
        return
      }
      sendEvt('message_start', {
        type: 'message_start',
        message: { id: 'msg_2', model: 'claude-sonnet-4-20250514', usage: { input_tokens: 1200, cache_read_input_tokens: 1000 } },
      })
      sendEvt('content_block_start', { type: 'content_block_start', index: 0, content_block: { type: 'text', text: '' } })
      sendEvt('content_block_delta', { type: 'content_block_delta', index: 0, delta: { type: 'text_delta', text: 'Anthropic stream ' } })
      sendEvt('content_block_delta', { type: 'content_block_delta', index: 0, delta: { type: 'text_delta', text: 'complete.' } })
      sendEvt('content_block_stop', { type: 'content_block_stop', index: 0 })
      sendEvt('message_delta', { type: 'message_delta', delta: { stop_reason: 'end_turn' }, usage: { output_tokens: 25 } })
      res.end()
    })
  })
  await new Promise<void>(r => stub.listen(0, '127.0.0.1', () => r()))
  const addr = stub.address()
  assert.ok(addr && typeof addr === 'object')

  const deltas: StreamDelta[] = []
  try {
    const out = await runNativeAgentLoop({
      connection: {
        id: 'c-anth',
        name: 'Anthropic',
        protocol: 'anthropic',
        baseUrl: `http://127.0.0.1:${addr.port}`,
        credentialEnv: '',
        model: 'claude-sonnet-4-20250514',
        thinking: true,
        toolProfile: 'scoped_write',
      },
      systemPrompt: 'System contract instructions',
      userPrompt: 'Run shell check and finish.',
      workspace: ws,
      onDelta: d => deltas.push(d),
    })

    assert.equal(out.answer, 'Anthropic stream complete.')
    assert.equal(out.attestation.cachedInputTokens, 1800)
    assert.equal(out.attestation.cacheCreationTokens, 200)
    assert.ok(deltas.some(d => d.kind === 'reasoning' && d.chunk.includes('Checking workspace stream')))
    assert.ok(deltas.some(d => d.kind === 'shell' && d.chunk.includes('line1')))
    assert.ok(deltas.some(d => d.kind === 'shell' && d.chunk.includes('line2')))
    assert.ok(deltas.some(d => d.kind === 'text' && d.chunk.includes('Anthropic stream')))

    // Verify wire protocol: stream, ephemeral cache_control on system & last tool, thinking enabled, and thinking block echoed in turn 2
    const req1 = capturedRequests[0] as {
      stream?: boolean
      system?: { cache_control?: { type?: string } }[]
      tools?: { cache_control?: { type?: string } }[]
      thinking?: { type?: string }
    }
    assert.equal(req1.stream, true)
    assert.equal(req1.system?.[0]?.cache_control?.type, 'ephemeral')
    assert.equal(req1.tools?.at(-1)?.cache_control?.type, 'ephemeral')
    assert.equal(req1.thinking?.type, 'enabled')

    const req2 = capturedRequests[1] as { messages?: { role?: string; content?: unknown }[] }
    const assistantMsg = req2.messages?.find(m => m.role === 'assistant')?.content as { type: string; signature?: string }[] | undefined
    assert.ok(Array.isArray(assistantMsg))
    assert.equal(assistantMsg[0]?.type, 'thinking')
    assert.equal(assistantMsg[0]?.signature, 'sig_abc123')
  } finally {
    await new Promise<void>(r => stub.close(() => r()))
    rmSync(ws, { recursive: true, force: true })
  }
})

test('v51: brownfield multi-language auto-detection + syncRelease 3-way merge & conflict abort + /api/files candidate worktree', async () => {
  const root = mkdtempSync(join(tmpdir(), 'bench-v51-bf-'))
  const dataDir = mkdtempSync(join(tmpdir(), 'bench-v51-data-'))
  const repoDir = join(root, 'poly-app')
  mkdirSync(join(repoDir, 'app'), { recursive: true })
  mkdirSync(join(repoDir, 'packages', 'core'), { recursive: true })
  mkdirSync(join(repoDir, 'tests'), { recursive: true })
  writeFileSync(join(repoDir, 'package.json'), JSON.stringify({
    name: 'poly-app',
    scripts: { dev: 'node app/server.mjs', test: 'node --test tests/*.test.mjs' },
    devDependencies: { typescript: '^5.0.0' },
  }, null, 2))
  writeFileSync(join(repoDir, 'tsconfig.json'), '{"compilerOptions":{"strict":true}}')
  writeFileSync(join(repoDir, 'README.md'), '# Poly App\n')
  writeFileSync(join(repoDir, 'app', 'server.mjs'), 'export const appReady = true\n')
  writeFileSync(join(repoDir, 'packages', 'core', 'math.ts'), 'export const mul = (a: number, b: number) => a * b\n')
  writeFileSync(join(repoDir, 'tests', 'core.test.mjs'), 'import test from "node:test"; import assert from "node:assert/strict"; test("ok", () => assert.equal(1, 1))\n')

  git(repoDir, 'init', '-b', 'main')
  git(repoDir, 'add', '-A')
  git(repoDir, '-c', 'user.name=T', '-c', 'user.email=t@t', '-c', 'commit.gpgsign=false', 'commit', '-m', 'init brownfield')

  // 1. Stack detection discovers brownfield TS/Node directories and real test script
  const stack = detectProjectStack(repoDir)
  assert.equal(stack.isBrownfield, true)
  assert.equal(stack.constitutionId, 'brownfield-safe')
  assert.equal(stack.ecosystem, 'typescript')
  assert.ok(stack.recommendedWritablePaths.includes('app'))
  assert.ok(stack.recommendedWritablePaths.includes('packages'))
  assert.equal(stack.verifyCommand?.executable, 'npm')
  assert.deepEqual(stack.verifyCommand?.args, ['test'])
  assert.equal(stack.previewCommand, 'npm run dev')

  // 2. Python repo stack detection
  const pyDir = join(root, 'py-svc')
  mkdirSync(join(pyDir, 'api'), { recursive: true })
  writeFileSync(join(pyDir, 'pyproject.toml'), '[project]\nname="py-svc"\n')
  writeFileSync(join(pyDir, 'api', 'main.py'), 'def ping():\n    return {"ok": True}\n')
  writeFileSync(join(pyDir, 'app.py'), 'print("hello")\n')
  const pyStack = detectProjectStack(pyDir)
  assert.equal(pyStack.isBrownfield, true)
  assert.equal(pyStack.ecosystem, 'python')
  assert.ok(pyStack.recommendedWritablePaths.includes('api'))

  // 3. Real E2E Server + Brownfield detection + Candidate Worktree Files API + 3-way merge & conflict abort + worktree cleanup
  const mdataDir = join(root, 'mdata')
  const mergeRepo = join(root, 'merge-repo')
  mkdirSync(join(mergeRepo, 'src'), { recursive: true })
  writeFileSync(join(mergeRepo, 'README.md'), 'base\n')
  writeFileSync(join(mergeRepo, 'src', 'mod.mjs'), 'export const a = 1\n')
  git(mergeRepo, 'init', '-b', 'main')
  git(mergeRepo, 'add', '-A')
  git(mergeRepo, '-c', 'user.name=T', '-c', 'user.email=t@t', '-c', 'commit.gpgsign=false', 'commit', '-m', 'base')
  const baseSha = git(mergeRepo, 'rev-parse', 'HEAD')

  const app = await startApp(mdataDir, 0)
  try {
    const html = await (await fetch(`${app.url}/`)).text()
    const token = extractToken(html)
    const headers = {
      'x-harness-session': token,
      'x-harness-studio': 'default',
      'Content-Type': 'application/json',
      Origin: app.url,
    }
    const postAction = async (action: string, args: Record<string, unknown>, projectId = 'p-merge') => {
      const r = await fetch(`${app.url}/api/action`, {
        method: 'POST',
        headers,
        body: JSON.stringify({ action, commandId: `cmd-${Math.random().toString(36).slice(2)}`, projectId, args }),
      })
      return { status: r.status, body: await r.json() as Record<string, unknown> }
    }

    // Hire company developer employee so companyIssue staffs projects cleanly
    const devRes = await postAction('companyEmployee', { id: 'dev-v51', name: 'Ethan', roleId: 'engineering', concurrency: 2, expected: 0 }, '')
    assert.equal(devRes.status, 200)
    const coRes = await fetch(`${app.url}/api/company`, { headers })
    const coJson = await coRes.json() as { roles: { id: string; version: number }[] }
    const engVer = coJson.roles.find(r => r.id === 'engineering')?.version ?? 1
    const staffArg = [{ id: 'dev-v51', revision: 1, roleVersion: engVer }]

    // Issue brownfield poly-app -> verifies brownfield TS dirs & npm test preserved cleanly
    const bfRes = await postAction('companyIssue', {
      projectId: 'proj-bf',
      name: 'Poly App',
      rootDirectory: repoDir,
      sourceDirectories: [],
      goal: 'Add helper to packages/core/math.ts without breaking app/server.mjs',
      autoInitRepo: true,
      autoPipeline: true,
      employees: staffArg,
    }, '')
    assert.equal(bfRes.status, 200, JSON.stringify(bfRes.body))
    const bfFilesRes = await fetch(`${app.url}/api/files?project=proj-bf`, { headers })
    assert.equal(bfFilesRes.status, 200)
    const bfFilesJson = await bfFilesRes.json() as { entries: { path: string }[] }
    assert.ok(bfFilesJson.entries.some(e => e.path === 'packages/core/math.ts'))

    const bfBoardRes = await fetch(`${app.url}/api/board?project=proj-bf`, { headers })
    const bfBoard = await bfBoardRes.json() as { pipelines?: { constitution?: string }[] }
    assert.equal(bfBoard.pipelines?.[0]?.constitution, 'brownfield-safe')
    const bfCheckDb = new DatabaseSync(join(mdataDir, 'workspace.sqlite'), { readOnly: true })
    try {
      const cmdRow = bfCheckDb.prepare("SELECT executable, args FROM repo_commands WHERE project_id='proj-bf' AND id='verify'").get() as { executable: string; args: string }
      assert.equal(cmdRow.executable, 'npm')
      assert.deepEqual(JSON.parse(cmdRow.args), ['test'])
    } finally {
      bfCheckDb.close()
    }

    // Issue merge-repo project for 3-way merge, candidate worktree browsing & conflict tests
    const mRes = await postAction('companyIssue', {
      projectId: 'p-merge',
      name: 'Merge Test',
      rootDirectory: mergeRepo,
      sourceDirectories: [],
      goal: 'Test 3-way merge & conflict abort',
      autoInitRepo: true,
      employees: staffArg,
    }, '')
    assert.equal(mRes.status, 200, JSON.stringify(mRes.body))
    const mergeIssueId = String(mRes.body.issueId)

    const specRes = await postAction('spec', {
      issueId: mergeIssueId,
      description: 'Merge & conflict verification spec',
      rules: [{ repoId: 'app', paths: ['src', 'README.md'], anchors: [], checks: [{ id: 'verify', version: 1 }] }],
      scenarios: [],
      milestones: [
        { id: 'M1', title: 'Slice 1', stageKind: 'build', repoId: 'app', goal: 'Modify mod.mjs' },
        { id: 'M2', title: 'Slice 2', stageKind: 'build', repoId: 'app', goal: 'Conflict test' },
      ],
    }, 'p-merge')
    assert.equal(specRes.status, 200, JSON.stringify(specRes.body))
    const decRes = await postAction('decideSpec', {
      id: specRes.body.id,
      digest: specRes.body.digest,
      approve: true,
    }, 'p-merge')
    assert.equal(decRes.status, 200, JSON.stringify(decRes.body))

    const t1Res = await postAction('task', { issueId: mergeIssueId, repoId: 'app', title: 'Slice 1', milestoneId: 'M1', stageKind: 'build' }, 'p-merge')
    const t2Res = await postAction('task', { issueId: mergeIssueId, repoId: 'app', title: 'Slice 2', milestoneId: 'M2', stageKind: 'build' }, 'p-merge')
    assert.equal(t1Res.status, 200)
    assert.equal(t2Res.status, 200)
    const t1Id = String(t1Res.body.id)
    const t2Id = String(t2Res.body.id)

    const sqlite = new DatabaseSync(join(mdataDir, 'workspace.sqlite'))
    let wt1 = ''
    let candSha = ''
    let snapObj: Record<string, unknown>
    let memberId = ''
    try {
      const mRow = sqlite.prepare("SELECT id, role_id, role_version FROM members WHERE project_id='p-merge' LIMIT 1").get() as { id: string; role_id: string; role_version: number }
      memberId = mRow.id

      wt1 = join(root, 'wt1')
      git(mergeRepo, 'worktree', 'add', '--detach', wt1, baseSha)
      writeFileSync(join(wt1, 'src', 'mod.mjs'), 'export const a = 1\nexport const b = 2\nexport const fromCandidate = true\n')
      writeFileSync(join(wt1, 'src', 'candidate-only.mjs'), 'export const previewMe = 123\n')
      git(wt1, 'add', '-A')
      git(wt1, '-c', 'user.name=T', '-c', 'user.email=t@t', '-c', 'commit.gpgsign=false', 'commit', '-m', 'slice candidate')
      candSha = git(wt1, 'rev-parse', 'HEAD')

      // Advance main independently on README.md (non-conflicting divergence!)
      writeFileSync(join(mergeRepo, 'README.md'), 'base\nextra main note\n')
      git(mergeRepo, 'add', '-A')
      git(mergeRepo, '-c', 'user.name=T', '-c', 'user.email=t@t', '-c', 'commit.gpgsign=false', 'commit', '-m', 'main diverged cleanly')

      snapObj = {
        projectId: 'p-merge',
        issueId: mergeIssueId,
        taskId: t1Id,
        repoId: 'app',
        baselineCommit: baseSha,
        directory: mergeRepo,
        baselineBranch: 'main',
        rule: { repoId: 'app', baseline: baseSha, paths: ['src', 'README.md'], anchors: [], checks: [] },
        revision: 2,
        generation: 1,
        memberId: mRow.id,
        roleId: mRow.role_id,
        roleVersion: mRow.role_version,
        instructions: 'Build',
        skills: [],
        executor: { kind: 'opencode', executable: 'node', credential_env: '', version: '1', probe: '{}' },
        objective: 'Modify mod.mjs',
        commands: [],
        sources: [],
        trial: null,
        stageKind: 'build',
      }
      sqlite.prepare(`
        INSERT INTO work_runs(id,project_id,task_id,member_id,status,workspace,commit_sha,artifact_digest,snapshot,attempt,auto_accept)
        VALUES ('run-m1','p-merge',?,?,'accepted',?,?,'sha-cand1',?,1,1)
      `).run(t1Id, memberId, wt1, candSha, JSON.stringify(snapObj))
      sqlite.prepare(`
        INSERT INTO test_receipts(id,run_id,command_id,command_version,commit_sha,passed,exit_code,output)
        VALUES ('rc-m1','run-m1','verify',1,?,1,0,'ok')
      `).run(candSha)
    } finally {
      sqlite.close()
    }

    // Verify /api/files lists candidateWorktrees & allows previewing candidate-only.mjs BEFORE sync
    const candFilesRes = await fetch(`${app.url}/api/files?project=p-merge&run=run-m1`, { headers })
    assert.equal(candFilesRes.status, 200)
    const candFilesJson = await candFilesRes.json() as {
      activeWorktreeRunId: string
      candidateWorktrees: { runId: string }[]
      entries: { path: string }[]
    }
    assert.equal(candFilesJson.activeWorktreeRunId, 'run-m1')
    assert.ok(candFilesJson.candidateWorktrees.some(c => c.runId === 'run-m1'))
    assert.ok(candFilesJson.entries.some(e => e.path === 'src/candidate-only.mjs'))

    const candReadRes = await fetch(`${app.url}/api/file-content?project=p-merge&run=run-m1&path=src%2Fcandidate-only.mjs`, { headers })
    assert.equal(candReadRes.status, 200)
    const candReadJson = await candReadRes.json() as { content: string }
    assert.ok(candReadJson.content.includes('previewMe = 123'))

    // Execute syncRelease -> must perform 3-way merge, keep README.md + merge src/mod.mjs + remove wt1 + update baseline_commit!
    const sync1 = await postAction('syncRelease', { runs: ['run-m1'] })
    assert.equal(sync1.status, 200, JSON.stringify(sync1.body))
    const syncedList = sync1.body.synced as { mode: string }[]
    assert.equal(syncedList[0]?.mode, 'three-way-merge')
    assert.ok(readFileSync(join(mergeRepo, 'README.md'), 'utf8').includes('extra main note'))
    assert.ok(readFileSync(join(mergeRepo, 'src', 'mod.mjs'), 'utf8').includes('fromCandidate = true'))
    assert.equal(existsSync(wt1), false, 'synced temporary worktree should be removed cleanly')
    const newMainHead = git(mergeRepo, 'rev-parse', 'HEAD')

    const sqliteCheck = new DatabaseSync(join(mdataDir, 'workspace.sqlite'), { readOnly: true })
    try {
      const repoRow = sqliteCheck.prepare("SELECT baseline_commit FROM repos WHERE project_id='p-merge' AND id='app'").get() as { baseline_commit: string }
      assert.equal(repoRow.baseline_commit, newMainHead)
    } finally {
      sqliteCheck.close()
    }

    // Conflicting merge test -> must abort merge cleanly, leave main working tree clean, preserve baseline_commit
    const wt2 = join(root, 'wt2')
    git(mergeRepo, 'worktree', 'add', '--detach', wt2, newMainHead)
    writeFileSync(join(wt2, 'src', 'mod.mjs'), 'export const a = 111\nexport const b = 2\n')
    git(wt2, 'add', '-A')
    git(wt2, '-c', 'user.name=T', '-c', 'user.email=t@t', '-c', 'commit.gpgsign=false', 'commit', '-m', 'cand conflict')
    const cand2 = git(wt2, 'rev-parse', 'HEAD')

    writeFileSync(join(mergeRepo, 'src', 'mod.mjs'), 'export const a = 999\nexport const b = 2\n')
    git(mergeRepo, 'add', '-A')
    git(mergeRepo, '-c', 'user.name=T', '-c', 'user.email=t@t', '-c', 'commit.gpgsign=false', 'commit', '-m', 'main conflict')
    const preConflictHead = git(mergeRepo, 'rev-parse', 'HEAD')

    const sqlite2 = new DatabaseSync(join(mdataDir, 'workspace.sqlite'))
    try {
      const snap2 = { ...snapObj, taskId: t2Id, baselineCommit: newMainHead, rule: { ...(snapObj.rule as Record<string, unknown>), baseline: newMainHead } }
      sqlite2.prepare(`
        INSERT INTO work_runs(id,project_id,task_id,member_id,status,workspace,commit_sha,artifact_digest,snapshot,attempt,auto_accept)
        VALUES ('run-m2','p-merge',?,?,'accepted',?,?,'sha-cand2',?,1,1)
      `).run(t2Id, memberId, wt2, cand2, JSON.stringify(snap2))
      sqlite2.prepare(`
        INSERT INTO test_receipts(id,run_id,command_id,command_version,commit_sha,passed,exit_code,output)
        VALUES ('rc-m2','run-m2','verify',1,?,1,0,'ok')
      `).run(cand2)
    } finally {
      sqlite2.close()
    }

    const conflictSync = await postAction('syncRelease', { runs: ['run-m2'] })
    assert.notEqual(conflictSync.status, 200)
    assert.match(String(conflictSync.body.error || ''), /三路自动合并存在冲突.*src\/mod\.mjs/)
    assert.equal(git(mergeRepo, 'status', '--porcelain'), '', 'conflict must abort cleanly leaving working tree spotless')
    assert.equal(git(mergeRepo, 'rev-parse', 'HEAD'), preConflictHead, 'main HEAD must stay unchanged on conflict')

    const sqliteCheck2 = new DatabaseSync(join(mdataDir, 'workspace.sqlite'), { readOnly: true })
    try {
      const repoRow = sqliteCheck2.prepare("SELECT baseline_commit FROM repos WHERE project_id='p-merge' AND id='app'").get() as { baseline_commit: string }
      assert.equal(repoRow.baseline_commit, newMainHead, 'baseline_commit must not advance when conflict aborted')
    } finally {
      sqliteCheck2.close()
    }
  } finally {
    await app.close()
    rmSync(root, { recursive: true, force: true })
    rmSync(dataDir, { recursive: true, force: true })
  }
})
