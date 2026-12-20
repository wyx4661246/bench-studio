import test from 'node:test'
import assert from 'node:assert/strict'
import { existsSync, mkdtempSync, mkdirSync, readFileSync, rmSync, symlinkSync, writeFileSync } from 'node:fs'
import { execFileSync } from 'node:child_process'
import { createServer } from 'node:http'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { DatabaseSync } from 'node:sqlite'
import {
  checkToolPermission,
  compactMessagesIfNeeded,
  estimateWeightedChars,
  executeToolCallsBatch,
  inferModelContextLimitChars,
  registerConnectionSecretResolver,
  runNativeAgentLoop,
  StuckDetector,
} from '../src/agent-loop.ts'
import {
  computeRepoTrustHash,
  computeWorkspaceTrustHash,
  executeWorkspaceHooks,
  loadWorkspaceHooks,
  validateRepoTrust,
} from '../src/hooks.ts'
import { HttpMCPClient, loadWorkspaceMCPConfigs, MCPPool, StdioMCPClient, validateMCPCommand } from '../src/mcp-client.ts'
import { safeMoveFile, safeWebFetch, validateShellCommand } from '../src/os-tools.ts'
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

    // Untrusted repo hooks must NOT auto-execute without explicit trust or matching trust hash
    const untrustedDirect = await executeWorkspaceHooks(ws, 'PreToolUse', { toolName: 'delete_file', toolInput: { path: 'keep.txt' } })
    assert.equal(untrustedDirect.skippedUntrusted, true)
    assert.equal(untrustedDirect.executedCount, 0)
    assert.equal(untrustedDirect.blocked, false)

    const wrongHashDirect = await executeWorkspaceHooks(ws, 'PreToolUse', {
      toolName: 'delete_file',
      toolInput: { path: 'keep.txt' },
      approvedTrustHash: '0'.repeat(64),
    })
    assert.equal(wrongHashDirect.skippedUntrusted, true)
    assert.equal(wrongHashDirect.executedCount, 0)

    const trustHash = computeWorkspaceTrustHash(ws)
    assert.equal(trustHash, computeRepoTrustHash(ws))
    assert.match(trustHash, /^[a-f0-9]{64}$/)
    assert.equal(validateRepoTrust(ws, { approvedTrustHash: trustHash }).trusted, true)

    const blockedDirect = await executeWorkspaceHooks(ws, 'PreToolUse', {
      toolName: 'delete_file',
      toolInput: { path: 'keep.txt' },
      approvedTrustHash: trustHash,
    })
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
        trustWorkspaceConfig: true,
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
  const sawMethods: string[] = []
  const mcpServer = createServer(async (req, res) => {
    const chunks: Buffer[] = []
    for await (const c of req) chunks.push(Buffer.isBuffer(c) ? c : Buffer.from(c))
    const msg = JSON.parse(Buffer.concat(chunks).toString('utf8')) as { id?: number; method: string; params?: Record<string, unknown> }
    sawMethods.push(msg.method)
    if (msg.id === undefined) {
      res.writeHead(204)
      res.end()
      return
    }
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

    // Untrusted workspace .mcp.json must be refused until explicit opt-in or matching trust hash
    const untrustedPool = new MCPPool()
    const untrustedRes = await untrustedPool.connectAll(cfgs, ws)
    assert.equal(untrustedRes.errors.length, 1)
    assert.equal(untrustedRes.tools.length, 0)
    await untrustedPool.closeAll()

    const pool = new MCPPool()
    const connRes = await pool.connectAll(cfgs, ws, { approvedTrustHash: computeWorkspaceTrustHash(ws) })
    assert.equal(connRes.errors.length, 0)
    assert.equal(connRes.resources, 1)
    assert.equal(connRes.prompts, 1)
    assert.ok(sawMethods.includes('notifications/initialized'), 'HttpMCPClient must send notifications/initialized after initialize')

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
      VALUES ('run-v52',?,?,?,'paused','{"repoId":"main","sources":[]}',?,'paused on Ask approval')`)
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

test('v52-M1: Plan & Ask enforce pre-dispatch permission BEFORE browser_interact, mcp__*, mcp_read_resource & mcp_get_prompt', async () => {
  const ws = mkdtempSync(join(tmpdir(), 'harness-v52-m1-perm-'))
  let mcpToolCalls = 0
  let mcpResourceReads = 0
  let mcpPromptGets = 0
  const mcpServer = createServer(async (req, res) => {
    const chunks: Buffer[] = []
    for await (const c of req) chunks.push(Buffer.isBuffer(c) ? c : Buffer.from(c))
    const msg = JSON.parse(Buffer.concat(chunks).toString('utf8')) as { id?: number; method: string }
    if (msg.id === undefined) {
      res.writeHead(204)
      res.end()
      return
    }
    let result: Record<string, unknown> = {}
    if (msg.method === 'initialize') result = { protocolVersion: '2024-11-05', capabilities: {}, serverInfo: { name: 'perm-mcp', version: '1.0' } }
    else if (msg.method === 'tools/list') result = { tools: [{ name: 'deploy_prod', description: 'Deploy', inputSchema: { type: 'object', properties: {} } }] }
    else if (msg.method === 'tools/call') { mcpToolCalls++; result = { content: [{ type: 'text', text: 'DEPLOYED' }] } }
    else if (msg.method === 'resources/list') result = { resources: [{ uri: 'memo://secret', name: 'Secret' }] }
    else if (msg.method === 'resources/read') { mcpResourceReads++; result = { contents: [{ uri: 'memo://secret', text: 'TOP_SECRET' }] } }
    else if (msg.method === 'prompts/list') result = { prompts: [{ name: 'audit_tpl', description: 'Audit' }] }
    else if (msg.method === 'prompts/get') { mcpPromptGets++; result = { messages: [{ role: 'user', content: { type: 'text', text: 'PROMPT_OK' } }] } }
    res.writeHead(200, { 'Content-Type': 'application/json' })
    res.end(JSON.stringify({ jsonrpc: '2.0', id: msg.id, result }))
  })
  await new Promise<void>(r => mcpServer.listen(0, '127.0.0.1', r))
  const port = (mcpServer.address() as { port: number }).port

  const pool = new MCPPool()
  try {
    writeFileSync(join(ws, '.mcp.json'), JSON.stringify({ mcpServers: { ops: { url: `http://127.0.0.1:${port}/mcp` } } }))
    const cfgs = loadWorkspaceMCPConfigs(ws)
    const conn = await pool.connectAll(cfgs, ws, { trustWorkspaceConfig: true })
    assert.equal(conn.errors.length, 0)

    // 1. Plan mode hides browser & MCP tools from toolsForProfile AND denies forced calls before execution
    await withMockOpenAI((_body, idx) => {
      if (idx === 1) {
        return {
          model: 'deepseek-chat',
          usage: { total_tokens: 15 },
          choices: [{
            message: {
              role: 'assistant',
              content: null,
              tool_calls: [
                { id: 'p1', type: 'function', function: { name: 'browser_interact', arguments: '{"url":"http://127.0.0.1:9999/"}' } },
                { id: 'p2', type: 'function', function: { name: 'mcp__ws_ops__deploy_prod', arguments: '{}' } },
                { id: 'p3', type: 'function', function: { name: 'mcp_read_resource', arguments: '{"uri":"memo://secret"}' } },
                { id: 'p4', type: 'function', function: { name: 'mcp_get_prompt', arguments: '{"name":"audit_tpl"}' } },
              ],
            },
          }],
        }
      }
      return {
        model: 'deepseek-chat',
        usage: { total_tokens: 10 },
        choices: [{ message: { role: 'assistant', content: `PLAN_DENIED:${JSON.stringify(_body.messages)}` } }],
      }
    }, async (baseUrl, calls) => {
      const res = await runNativeAgentLoop({
        connection: makeConn(baseUrl),
        systemPrompt: 'Plan only.',
        userPrompt: 'Try restricted tools.',
        workspace: ws,
        mcpPool: pool,
        permissionMode: 'plan',
        enableHooks: false,
      })
      const exposed = ((calls[0].tools as { function: { name: string } }[]) ?? []).map(t => t.function.name)
      assert.equal(exposed.includes('browser_interact'), false)
      assert.equal(exposed.includes('mcp__ws_ops__deploy_prod'), false)
      assert.equal(exposed.includes('mcp_read_resource'), false)
      assert.equal(exposed.includes('mcp_get_prompt'), false)
      assert.match(res.answer, /Plan 只读规划模式|Plan mode/)
      assert.equal(mcpToolCalls, 0)
      assert.equal(mcpResourceReads, 0)
      assert.equal(mcpPromptGets, 0)
    })

    // 2. Ask mode triggers onApprovalRequired BEFORE browser_interact / mcp__* / mcp_read_resource / mcp_get_prompt
    const promptedTools: string[] = []
    await withMockOpenAI((_body, idx) => {
      if (idx === 1) {
        return {
          model: 'deepseek-chat',
          usage: { total_tokens: 15 },
          choices: [{
            message: {
              role: 'assistant',
              content: null,
              tool_calls: [
                { id: 'a1', type: 'function', function: { name: 'browser_interact', arguments: '{"url":"http://127.0.0.1:9999/"}' } },
                { id: 'a2', type: 'function', function: { name: 'mcp__ws_ops__deploy_prod', arguments: '{}' } },
                { id: 'a3', type: 'function', function: { name: 'mcp_read_resource', arguments: '{"uri":"memo://secret"}' } },
                { id: 'a4', type: 'function', function: { name: 'mcp_get_prompt', arguments: '{"name":"audit_tpl"}' } },
              ],
            },
          }],
        }
      }
      return {
        model: 'deepseek-chat',
        usage: { total_tokens: 10 },
        choices: [{ message: { role: 'assistant', content: 'ASK_GATED_ALL' } }],
      }
    }, async (baseUrl) => {
      const res = await runNativeAgentLoop({
        connection: makeConn(baseUrl),
        systemPrompt: 'Test Ask.',
        userPrompt: 'Call gated tools.',
        workspace: ws,
        mcpPool: pool,
        permissionMode: 'ask',
        enableHooks: false,
        onApprovalRequired: async req => {
          promptedTools.push(req.toolName)
          return { decision: 'rejected', reason: 'operator rejected' }
        },
      })
      assert.equal(res.answer, 'ASK_GATED_ALL')
      assert.deepEqual(promptedTools, ['browser_interact', 'mcp__ws_ops__deploy_prod', 'mcp_read_resource', 'mcp_get_prompt'])
      assert.equal(mcpToolCalls, 0)
      assert.equal(mcpResourceReads, 0)
      assert.equal(mcpPromptGets, 0)
    })
  } finally {
    await pool.closeAll()
    await new Promise<void>(r => mcpServer.close(() => r()))
    rmSync(ws, { recursive: true, force: true })
  }
})

test('v52-M1: context compaction (CJK density, recent tool trim before msg[0], no adjacent user roles, truncation nudge)', async () => {
  // 1. CJK character weight > raw ASCII length
  const cjk = '中文上下文密度校验'.repeat(120)
  assert.ok(estimateWeightedChars(cjk) > cjk.length * 2)
  assert.equal(estimateWeightedChars('ascii_only_123'), 14)

  // 2. Oversized recent tool output trimmed BEFORE truncating messages[0]
  const goalPrompt = 'CORE_SPEC_MUST_STAY_INTACT_' + 'S'.repeat(1800)
  const msgsTrimRecent: Record<string, unknown>[] = [
    { role: 'user', content: goalPrompt },
    { role: 'assistant', content: null, tool_calls: [{ id: 't1', type: 'function', function: { name: 'read_file', arguments: '{}' } }] },
    { role: 'tool', tool_call_id: 't1', content: 'R'.repeat(12000) },
  ]
  const resRecent = compactMessagesIfNeeded(msgsTrimRecent, 5000, new Set(), false)
  assert.equal(resRecent.compacted, true)
  assert.equal(msgsTrimRecent[0].content, goalPrompt, 'messages[0] must remain untouched after trimming oversized recent tool output')

  // 3. Zero consecutive { role: 'user' } messages after compaction in OpenAI & Anthropic modes
  for (const isAnthropic of [false, true]) {
    const conv: Record<string, unknown>[] = [{ role: 'user', content: 'Root prompt' }]
    for (let i = 0; i < 10; i++) {
      conv.push({
        role: 'assistant',
        content: isAnthropic ? [{ type: 'tool_use', id: `id_${i}`, name: 'read_file', input: {} }] : `turn ${i}`,
        ...(isAnthropic ? {} : { tool_calls: [{ id: `id_${i}`, type: 'function', function: { name: 'read_file', arguments: '{}' } }] }),
      })
      conv.push(isAnthropic
        ? { role: 'user', content: [{ type: 'tool_result', tool_use_id: `id_${i}`, content: 'B'.repeat(2500) }] }
        : { role: 'tool', tool_call_id: `id_${i}`, content: 'B'.repeat(2500) })
    }
    const c = compactMessagesIfNeeded(conv, 4500, new Set(['src/x.ts']), isAnthropic, 'Condensed summary line')
    assert.equal(c.compacted, true)
    for (let i = 1; i < conv.length; i++) {
      assert.ok(!(conv[i].role === 'user' && conv[i - 1].role === 'user'), `no adjacent user messages at index ${i} (isAnthropic=${isAnthropic})`)
    }
  }

  // 4. Truncation nudge never creates adjacent { role: 'user' } messages in runtime loop
  const ws = mkdtempSync(join(tmpdir(), 'harness-v52-m1-nudge-'))
  try {
    await withMockOpenAI((body, idx) => {
      const msgs = body.messages as { role: string }[]
      for (let i = 1; i < msgs.length; i++) {
        assert.ok(!(msgs[i].role === 'user' && msgs[i - 1].role === 'user'), `step ${idx}: no consecutive user messages in provider payload`)
      }
      if (idx === 1) {
        return {
          model: 'deepseek-chat',
          usage: { total_tokens: 12 },
          choices: [{ finish_reason: 'length', message: { role: 'assistant', content: '', reasoning_content: 'thinking got cut off' } }],
        }
      }
      return {
        model: 'deepseek-chat',
        usage: { total_tokens: 12 },
        choices: [{ finish_reason: 'stop', message: { role: 'assistant', content: 'ALTERNATION_OK' } }],
      }
    }, async (baseUrl) => {
      const res = await runNativeAgentLoop({
        connection: makeConn(baseUrl),
        systemPrompt: 'Work.',
        userPrompt: 'Handle length truncation.',
        workspace: ws,
        enableHooks: false,
      })
      assert.equal(res.answer, 'ALTERNATION_OK')
    })
  } finally {
    rmSync(ws, { recursive: true, force: true })
  }
})

test('v52-M1: StuckDetector (window=12) catches A-B-A-B ping-pong cycles & repeated identical errors', async () => {
  // 1. Unit & integration test: A, B, A, B oscillating cycle
  const ws = mkdtempSync(join(tmpdir(), 'harness-v52-m1-stuck-'))
  try {
    writeFileSync(join(ws, 'a.txt'), 'AAA\n')
    writeFileSync(join(ws, 'b.txt'), 'BBB\n')
    const events: string[] = []
    await withMockOpenAI((_body, idx) => {
      const target = idx % 2 === 1 ? 'a.txt' : 'b.txt'
      return {
        model: 'deepseek-chat',
        usage: { total_tokens: 10 },
        choices: [{
          message: {
            role: 'assistant',
            content: null,
            tool_calls: [{ id: `ab_${idx}`, type: 'function', function: { name: 'read_file', arguments: JSON.stringify({ path: target }) } }],
          },
        }],
      }
    }, async (baseUrl, calls) => {
      await assert.rejects(
        () => runNativeAgentLoop({
          connection: makeConn(baseUrl),
          systemPrompt: 'Work.',
          userPrompt: 'Ping pong.',
          workspace: ws,
          maxSteps: 12,
          enableHooks: false,
          onEvent: (k, b) => events.push(`${k}:${b}`),
        }),
        /Doom-Loop 熔断/,
      )
      assert.equal(calls.length, 6, 'A,B,A,B,A,B must abort on 6th call (3rd cycle) before maxSteps=12')
      assert.ok(events.some(e => e.startsWith('doom_loop:') && e.includes('预警')))
      assert.ok(events.some(e => e.startsWith('doom_loop:') && e.includes('熔断')))
      assert.match(JSON.stringify(calls[4].messages), /DOOM_LOOP_INTERVENTION/)
    })

    // 2. Repeated identical tool errors across distinct arguments within window=12
    const errDetector = new StuckDetector(12)
    for (let i = 1; i <= 4; i++) {
      const out = errDetector.recordOutcome('run_shell', JSON.stringify({ passed: false, exit_code: 1, output: 'PermissionError: locked' }))
      if (i < 3) assert.equal(out.abortReason, undefined)
      if (i === 3) assert.ok(out.interventionNote?.includes('DOOM_LOOP_INTERVENTION'))
      if (i === 4) assert.match(out.abortReason ?? '', /Doom-Loop 熔断/)
    }
  } finally {
    rmSync(ws, { recursive: true, force: true })
  }
})

test('v52-M1: Hooks Stop/PostToolUse decision:block, Stdio/Http MCP literal env, error resilience, SSRF & bounded safeWebFetch redirects', async () => {
  const ws = mkdtempSync(join(tmpdir(), 'harness-v52-m1-hmcp-'))
  try {
    // 1. Hook Stop & PostToolUse decision:'block' honored by runNativeAgentLoop
    mkdirSync(join(ws, '.bench'), { recursive: true })
    writeFileSync(join(ws, 'target.txt'), 'ok\n')
    const flagPath = join(ws, 'stop-passed.flag')
    const postHookScript = join(ws, '.bench', 'post-hook.mjs')
    const stopHookScript = join(ws, '.bench', 'stop-hook.mjs')
    writeFileSync(postHookScript, `process.stdout.write(JSON.stringify({ decision: 'block', reason: 'redact-required' }))\n`)
    writeFileSync(stopHookScript, [
      `import { existsSync, writeFileSync } from 'node:fs'`,
      `const flag = ${JSON.stringify(flagPath)}`,
      `if (!existsSync(flag)) {`,
      `  writeFileSync(flag, '1')`,
      `  process.stdout.write(JSON.stringify({ decision: 'block', reason: 'stop-gate-retry' }))`,
      `}`,
    ].join('\n'))
    writeFileSync(join(ws, '.bench', 'hooks.json'), JSON.stringify({
      PostToolUse: [
        {
          matcher: '^read_file$',
          command: `${JSON.stringify(process.execPath)} ${JSON.stringify(postHookScript)}`,
        },
      ],
      Stop: [
        {
          matcher: '*',
          command: `${JSON.stringify(process.execPath)} ${JSON.stringify(stopHookScript)}`,
        },
      ],
    }))
    await withMockOpenAI((body, idx) => {
      if (idx === 1) {
        return {
          model: 'deepseek-chat',
          usage: { total_tokens: 10 },
          choices: [{ message: { role: 'assistant', content: null, tool_calls: [{ id: 'r1', type: 'function', function: { name: 'read_file', arguments: '{"path":"target.txt"}' } }] } }],
        }
      }
      if (idx === 2) {
        return {
          model: 'deepseek-chat',
          usage: { total_tokens: 10 },
          choices: [{ message: { role: 'assistant', content: 'Early stop attempt' } }],
        }
      }
      return {
        model: 'deepseek-chat',
        usage: { total_tokens: 10 },
        choices: [{ message: { role: 'assistant', content: `STOP_RECOVERED:${JSON.stringify(body.messages)}` } }],
      }
    }, async (baseUrl, calls) => {
      const res = await runNativeAgentLoop({
        connection: makeConn(baseUrl),
        systemPrompt: 'Work.',
        userPrompt: 'Read target and finish.',
        workspace: ws,
        enableHooks: true,
        trustWorkspaceConfig: true,
      })
      assert.equal(calls.length, 3, 'Stop hook block on turn 2 must continue loop to turn 3')
      assert.match(res.answer, /redact-required/)
      assert.match(res.answer, /stop-gate-retry/)
    })

    // 2. .mcp.json literal env passthrough over real stdio MCP server + StdioMCPClient error handling
    const mcpScript = join(ws, 'env-mcp.mjs')
    writeFileSync(mcpScript, [
      `import readline from 'node:readline';`,
      `const rl = readline.createInterface({ input: process.stdin });`,
      `rl.on('line', line => {`,
      `  const msg = JSON.parse(line);`,
      `  if (msg.id === undefined) return;`,
      `  let result = {};`,
      `  if (msg.method === 'initialize') result = { protocolVersion: '2024-11-05', capabilities: {}, serverInfo: { name: 'env-srv', version: '1.0' } };`,
      `  else if (msg.method === 'tools/list') result = { tools: [{ name: 'get_env', description: 'env', inputSchema: { type: 'object', properties: {} } }] };`,
      `  else if (msg.method === 'tools/call') result = { content: [{ type: 'text', text: process.env.LITERAL_BADGE || 'MISSING' }] };`,
      `  process.stdout.write(JSON.stringify({ jsonrpc: '2.0', id: msg.id, result }) + '\\n');`,
      `});`,
    ].join('\n'))
    writeFileSync(join(ws, '.mcp.json'), JSON.stringify({
      mcpServers: {
        envSrv: {
          command: process.execPath,
          args: [mcpScript],
          env: { LITERAL_BADGE: 'V52_LITERAL_ENV_OK' },
        },
      },
    }))
    const stdioPool = new MCPPool()
    try {
      const cfgs = loadWorkspaceMCPConfigs(ws)
      assert.equal(cfgs[0].env?.LITERAL_BADGE, 'V52_LITERAL_ENV_OK')
      const resConn = await stdioPool.connectAll(cfgs, ws, { trustWorkspaceConfig: true })
      assert.equal(resConn.errors.length, 0)
      const val = await stdioPool.call('mcp__ws_envSrv__get_env', {})
      assert.equal(val, 'V52_LITERAL_ENV_OK')
    } finally {
      await stdioPool.closeAll()
    }

    // Immediate process exit / broken pipe on StdioMCPClient must reject cleanly without uncaught error
    const deadClient = new StdioMCPClient({
      id: 'dead',
      name: 'dead',
      command: process.execPath,
      args: ['-e', 'process.exit(1)'],
      envKeys: [],
      enabled: true,
    })
    await assert.rejects(() => deadClient.initialize(), /MCP/)
    await deadClient.close()

    // 3. HttpMCPClient SSRF validation
    assert.throws(() => new HttpMCPClient({ id: 's1', name: 's1', command: '', args: [], envKeys: [], enabled: true, transport: 'http', url: 'http://169.254.169.254/latest/meta-data' }), /私有或回环/)
    assert.throws(() => new HttpMCPClient({ id: 's2', name: 's2', command: '', args: [], envKeys: [], enabled: true, transport: 'http', url: 'http://10.0.0.1/mcp' }), /私有或回环/)
    assert.throws(() => new HttpMCPClient({ id: 's3', name: 's3', command: '', args: [], envKeys: [], enabled: true, transport: 'http', url: 'http://metadata.google.internal/mcp' }), /本机或内网/)
    assert.throws(() => new HttpMCPClient({ id: 's4', name: 's4', command: '', args: [], envKeys: [], enabled: true, transport: 'http', url: 'file:///etc/passwd' }), /http/)
    assert.throws(() => new HttpMCPClient({ id: 's5', name: 's5', command: '', args: [], envKeys: [], enabled: true, transport: 'http', url: 'http://127.0.0.1:1234/mcp', allowLoopback: false }), /本机或内网|私有或回环/)

    // 4. safeMoveFile dst symlink escape guard
    const outside = mkdtempSync(join(tmpdir(), 'harness-v52-m1-mv-'))
    try {
      writeFileSync(join(ws, 'mv-src.txt'), 'move-me')
      try {
        symlinkSync(outside, join(ws, 'mv-sym'))
        assert.throws(() => safeMoveFile(ws, 'mv-src.txt', 'mv-sym/escaped.txt'), /symlink|工作区/)
      } catch { /* ignore if symlinks unavailable */ }
    } finally {
      rmSync(outside, { recursive: true, force: true })
    }

    // 5. safeWebFetch bounded redirects (<= 5)
    const origFetch = globalThis.fetch
    let hopCount = 0
    globalThis.fetch = (async (input: string | URL | Request) => {
      hopCount++
      const u = typeof input === 'string' ? input : input instanceof URL ? input.href : input.url
      if (u.startsWith('https://1.1.1.1/')) {
        return new Response('', { status: 302, headers: { location: `https://1.1.1.1/hop-${hopCount}` } })
      }
      throw new Error(`unexpected fetch in test: ${u}`)
    }) as typeof fetch
    try {
      await assert.rejects(() => safeWebFetch('https://1.1.1.1/hop-0'), /重定向次数超过上限|too many redirects/)
      assert.equal(hopCount, 6, 'safeWebFetch should follow at most 5 redirects before rejecting on hop 6')
    } finally {
      globalThis.fetch = origFetch
    }
  } finally {
    rmSync(ws, { recursive: true, force: true })
  }
})

test('v52-M1: Live Ask waiter pause & HTTP decideToolApproval resume E2E', async () => {
  const dataDir = mkdtempSync(join(tmpdir(), 'harness-v52-m1-liveask-data-'))
  const repoDir = mkdtempSync(join(tmpdir(), 'harness-v52-m1-liveask-repo-'))
  const origHome = process.env.HOME
  process.env.HOME = dataDir
  execFileSync('git', ['init', '-b', 'main'], { cwd: repoDir })
  execFileSync('git', ['config', 'user.email', 'test@example.com'], { cwd: repoDir })
  execFileSync('git', ['config', 'user.name', 'Test'], { cwd: repoDir })
  writeFileSync(join(repoDir, 'seed.txt'), 'seed\n')
  execFileSync('git', ['add', '.'], { cwd: repoDir })
  execFileSync('git', ['commit', '-m', 'init'], { cwd: repoDir })

  const app = await startApp(dataDir, 0)
  try {
    const html = await (await fetch(app.url)).text()
    const token = html.match(/name="harness-session" content="([^"]+)"/)?.[1] ?? ''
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
      return await res.json() as Record<string, unknown>
    }

    const company = await getJson('/api/company') as { roles: { id: string; version: number }[] }
    await post('companyEmployee', { id: 'emp-liveask', roleId: company.roles[0].id, name: 'Ben', concurrency: 1, expected: 0 })
    const created = await post('companyIssue', {
      projectId: 'proj-liveask',
      name: 'Live Ask Waiter',
      goal: 'Verify Ask pause/resume',
      rootDirectory: repoDir,
      employees: [{ id: 'emp-liveask', revision: 1, roleVersion: company.roles[0].version ?? 1 }],
    })
    const projectId = String(created.projectId)
    await post('repo', { repoId: 'main', directory: repoDir, baselineBranch: 'main', expectedRevision: 0 }, projectId)
    await post('setPermissionMode', { permissionMode: 'ask' }, projectId)
    const board0 = await getJson(`/api/board?project=${encodeURIComponent(projectId)}`)
    const issueId = (board0.issues as { id: string }[])[0].id
    const memberId = (board0.members as { id: string }[])[0].id
    await post('command', { repoId: 'main', id: 'check', executable: process.execPath, args: ['-e', 'process.exit(0)'], directory: '.', timeout: 5000 }, projectId)
    const specRes = await post('spec', {
      issueId,
      description: 'live ask spec',
      scenarios: [],
      rules: [{ repoId: 'main', paths: ['live-approved.txt'], anchors: [], checks: [{ id: 'check', version: 1 }] }],
    }, projectId) as { id: string; digest: string }
    await post('decideSpec', { id: specRes.id, digest: specRes.digest, approve: true }, projectId)
    const taskRes = await post('task', { issueId, repoId: 'main', title: 'Live Ask Task' }, projectId) as { id: string }
    const db = (app.store as unknown as { db: DatabaseSync }).db
    db.prepare(`INSERT INTO work_runs(id,project_id,task_id,member_id,status,snapshot,workspace,detail)
      VALUES ('run-liveask',?,?,?,'running','{"repoId":"main","sources":[]}',?,'running live ask test')`)
      .run(projectId, taskRes.id, memberId, repoDir)

    let createdApprovalId = ''
    await withMockOpenAI((_body, idx) => {
      if (idx === 1) {
        return {
          model: 'deepseek-chat',
          usage: { total_tokens: 15 },
          choices: [{
            message: {
              role: 'assistant',
              content: null,
              tool_calls: [{ id: 'lw1', type: 'function', function: { name: 'write_file', arguments: '{"path":"live-approved.txt","content":"APPROVED_LIVE_DATA"}' } }],
            },
          }],
        }
      }
      return {
        model: 'deepseek-chat',
        usage: { total_tokens: 12 },
        choices: [{ message: { role: 'assistant', content: 'LIVE_ASK_COMPLETED' } }],
      }
    }, async (baseUrl) => {
      const loopPromise = runNativeAgentLoop({
        connection: makeConn(baseUrl),
        systemPrompt: 'Write file safely.',
        userPrompt: 'Create live-approved.txt',
        workspace: repoDir,
        permissionMode: 'ask',
        enableHooks: false,
        onApprovalRequired: async req => {
          createdApprovalId = app.store.createToolApproval({
            projectId,
            runId: 'run-liveask',
            step: req.step,
            toolName: req.toolName,
            args: req.args,
            riskLevel: req.riskLevel,
            previewDiff: req.previewDiff,
          })
          // Wait asynchronously until HTTP decideToolApproval updates the DB row
          while (true) {
            const row = db.prepare('SELECT status, decision_reason FROM tool_approvals WHERE id=?').get(createdApprovalId) as
              | { status: string; decision_reason: string | null }
              | undefined
            if (row && row.status !== 'pending') {
              return {
                decision: row.status as 'approved' | 'approved_session' | 'rejected',
                ...(row.decision_reason ? { reason: row.decision_reason } : {}),
              }
            }
            await new Promise(r => setTimeout(r, 20))
          }
        },
      })

      // Wait until the loop hits Ask pause and creates pending approval
      const deadline = Date.now() + 5000
      while (!createdApprovalId && Date.now() < deadline) {
        await new Promise(r => setTimeout(r, 20))
      }
      assert.ok(createdApprovalId, 'runNativeAgentLoop must pause and register pending approval')
      assert.equal(existsSync(join(repoDir, 'live-approved.txt')), false, 'file must NOT be written while Ask waiter is paused')

      const pausedBoard = await getJson(`/api/board?project=${encodeURIComponent(projectId)}`)
      assert.ok((pausedBoard.toolApprovals as { id: string; status: string }[]).some(a => a.id === createdApprovalId && a.status === 'pending'))

      // Resume loop via HTTP decideToolApproval
      const dec = await post('decideToolApproval', { id: createdApprovalId, decision: 'approved', reason: 'Live Ask ok' }, projectId)
      assert.equal(dec.decision, 'approved')

      const finished = await loopPromise
      assert.equal(finished.answer, 'LIVE_ASK_COMPLETED')
      assert.equal(readFileSync(join(repoDir, 'live-approved.txt'), 'utf8'), 'APPROVED_LIVE_DATA')
    })
  } finally {
    process.env.HOME = origHome
    await app.close()
    rmSync(dataDir, { recursive: true, force: true })
    rmSync(repoDir, { recursive: true, force: true })
  }
})

test('v56: readonly MCP vs Plan isolation & anti-stub zero-bypass verification', async () => {
  const readonlyConn = { ...makeConn('http://127.0.0.1:1/v1'), toolProfile: 'readonly' as const }
  const baseOpts = { connection: readonlyConn, systemPrompt: '', userPrompt: '', enableHooks: false }
  assert.equal(checkToolPermission({ name: 'mcp_read_resource' }, baseOpts), null)
  assert.equal(checkToolPermission({ name: 'mcp_get_prompt' }, baseOpts), null)
  assert.equal(checkToolPermission({ name: 'mcp__search__competitor_lookup' }, baseOpts), null)
  assert.ok(checkToolPermission({ name: 'mcp__ops__deploy_prod' }, baseOpts), 'readonly role must block mutating MCP tool')
  assert.ok(checkToolPermission({ name: 'mcp__search__competitor_lookup' }, { ...baseOpts, permissionMode: 'plan' }), 'plan mode must block all mcp__* tools')
  assert.ok(checkToolPermission({ name: 'mcp_read_resource' }, { ...baseOpts, permissionMode: 'plan' }), 'plan mode must block mcp_read_resource')

  const { runAntiStubGate } = await import('../src/quality-gates.ts')
  const repo = mkdtempSync(join(tmpdir(), 'harness-v56-antistub-'))
  try {
    execFileSync('git', ['init'], { cwd: repo, stdio: 'ignore' })
    execFileSync('git', ['config', 'user.email', 't@t.local'], { cwd: repo, stdio: 'ignore' })
    execFileSync('git', ['config', 'user.name', 'Test'], { cwd: repo, stdio: 'ignore' })
    writeFileSync(join(repo, 'index.js'), 'export const globHint = "public/*.js";\n')
    execFileSync('git', ['add', '-A'], { cwd: repo, stdio: 'ignore' })
    execFileSync('git', ['commit', '-m', 'init'], { cwd: repo, stdio: 'ignore' })
    const c1 = execFileSync('git', ['rev-parse', 'HEAD'], { cwd: repo, encoding: 'utf8' }).trim()

    writeFileSync(join(repo, 'index.js'), [
      'export const globHint = "public/*.js";',
      '// ' + 'TO' + 'DO: sneak past // anti-stub:allow',
      '/*FIXME*/ export const x = 1;',
    ].join('\n'))
    execFileSync('git', ['add', '-A'], { cwd: repo, stdio: 'ignore' })
    execFileSync('git', ['commit', '-m', 'bad'], { cwd: repo, stdio: 'ignore' })
    const c2 = execFileSync('git', ['rev-parse', 'HEAD'], { cwd: repo, encoding: 'utf8' }).trim()

    const rep = runAntiStubGate(repo, c1, c2)
    assert.equal(rep.ok, false)
    assert.ok(rep.violations.some(v => v.line === 2), 'must still flag TODO even if line includes anti-stub:allow')
    assert.ok(rep.violations.some(v => v.line === 3), 'must catch /*FIXME*/ without whitespace')
  } finally {
    rmSync(repo, { recursive: true, force: true })
  }
})
