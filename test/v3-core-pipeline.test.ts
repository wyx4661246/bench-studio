import test from 'node:test'
import assert from 'node:assert/strict'
import { execFileSync } from 'node:child_process'
import { createServer } from 'node:http'
import { mkdtempSync, mkdirSync, readFileSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { startApp } from '../src/server.ts'
import { runBrowserSmokeCheck } from '../src/browser-check.ts'
import { compactMessagesIfNeeded } from '../src/agent-loop.ts'

function git(cwd: string, ...args: string[]) {
  return execFileSync('git', ['-C', cwd, ...args], {
    encoding: 'utf8',
    env: { ...process.env, GIT_OPTIONAL_LOCKS: '0' },
  }).trim()
}

function makeRepo(dir: string, files: Record<string, string>) {
  mkdirSync(dir, { recursive: true })
  git(dir, 'init', '-b', 'main')
  for (const [name, content] of Object.entries(files)) {
    const full = join(dir, name)
    mkdirSync(join(full, '..'), { recursive: true })
    writeFileSync(full, content, 'utf8')
  }
  git(dir, 'add', '-A')
  git(dir, '-c', 'user.name=Test', '-c', 'user.email=test@local.invalid', '-c', 'commit.gpgsign=false', 'commit', '-m', 'init')
}

async function startMockOpenAI(handler: (body: Record<string, unknown>, step: number) => Record<string, unknown>) {
  let calls = 0
  const server = createServer(async (req, res) => {
    const chunks: Buffer[] = []
    for await (const c of req) chunks.push(c)
    const body = JSON.parse(Buffer.concat(chunks).toString('utf8'))
    const reply = handler(body, ++calls)
    res.writeHead(200, { 'Content-Type': 'application/json' })
    res.end(JSON.stringify(reply))
  })
  await new Promise<void>(done => server.listen(0, '127.0.0.1', () => done()))
  const addr = server.address() as { port: number }
  return {
    url: `http://127.0.0.1:${addr.port}/v1`,
    close: () => new Promise<void>(done => server.close(() => done())),
  }
}

async function createClient(appUrl: string) {
  const html = await (await fetch(appUrl + '/')).text()
  const token = html.match(/name="harness-session" content="([0-9a-f]+)"/)?.[1]
  assert.ok(token)
  const headers = { 'x-harness-session': token, 'x-harness-studio': 'default' }
  return {
    async get(path: string) {
      const r = await fetch(appUrl + path, { headers })
      const d = await r.json()
      if (!r.ok) throw new Error(d.error || r.statusText)
      return d
    },
    async action(action: string, args: Record<string, unknown>, projectId = '') {
      const r = await fetch(appUrl + '/api/action', {
        method: 'POST',
        headers: { ...headers, 'Content-Type': 'application/json', origin: appUrl },
        body: JSON.stringify({ action, commandId: `${action}-${Math.random().toString(36).slice(2)}`, projectId, args }),
      })
      const d = await r.json()
      if (!r.ok) throw new Error(d.error || r.statusText)
      return d
    },
  }
}

async function waitFor<T>(fn: () => Promise<T | null | undefined>, timeoutMs = 25000): Promise<T> {
  const end = Date.now() + timeoutMs
  while (Date.now() < end) {
    const val = await fn()
    if (val) return val
    await new Promise(r => setTimeout(r, 120))
  }
  throw new Error('Timed out waiting for condition')
}

test('v0.3 native Agent Loop enforces tool-level path fencing and auto-repairs on outer gate failure', async () => {
  const root = mkdtempSync(join(tmpdir(), 'harness-v3-loop-'))
  const dataDir = join(root, 'data')
  const repoDir = join(root, 'app')
  makeRepo(repoDir, {
    'contracts/locked.txt': 'DO_NOT_TOUCH\n',
    'src/calc.mjs': 'export function answer() { return 0 }\n',
    'test.mjs': 'import { answer } from "./src/calc.mjs"; if (answer() !== 42) { console.error("Expected 42, got " + answer()); process.exit(1); }\n',
  })

  let sawForbiddenRefusal = false
  let sawRepairFeedback = false
  let turnCounter = 0

  const mock = await startMockOpenAI((body) => {
    const messages = body.messages as { role: string; content: string | null }[]
    const userText = messages.find(m => m.role === 'user')?.content ?? ''
    const lastTool = [...messages].reverse().find(m => m.role === 'tool')?.content ?? ''

    if (userText.includes('Expected 42, got 1')) {
      sawRepairFeedback = true
      if (!lastTool) {
        return {
          model: 'mock-reasoner',
          usage: { total_tokens: 100 },
          choices: [{ message: { role: 'assistant', content: null, tool_calls: [{ id: 'c_fix', type: 'function', function: { name: 'edit_file', arguments: JSON.stringify({ path: 'src/calc.mjs', old_text: 'return 1', new_text: 'return 42' }) } }] } }],
        }
      }
      return {
        model: 'mock-reasoner',
        usage: { total_tokens: 60 },
        choices: [{ message: { role: 'assistant', content: null, tool_calls: [{ id: 'c_sub2', type: 'function', function: { name: 'submit_deliverable', arguments: JSON.stringify({ summary: '已修复返回值为 42' }) } }] } }],
      }
    }

    turnCounter++
    if (turnCounter === 1) {
      // Attempt to edit locked contract file -> should be fenced in real time!
      return {
        model: 'mock-reasoner',
        usage: { total_tokens: 80 },
        choices: [{ message: { role: 'assistant', content: null, tool_calls: [{ id: 'c1', type: 'function', function: { name: 'write_file', arguments: JSON.stringify({ path: 'contracts/locked.txt', content: 'HACKED' }) } }] } }],
      }
    }
    if (turnCounter === 2) {
      if (lastTool.includes('写入被拒绝')) sawForbiddenRefusal = true
      // Write a buggy value (1 instead of 42) so outer gate fails and triggers auto-repair!
      return {
        model: 'mock-reasoner',
        usage: { total_tokens: 90 },
        choices: [{ message: { role: 'assistant', content: null, tool_calls: [{ id: 'c2', type: 'function', function: { name: 'write_file', arguments: JSON.stringify({ path: 'src/calc.mjs', content: 'export function answer() { return 1 }\n' }) } }] } }],
      }
    }
    return {
      model: 'mock-reasoner',
      usage: { total_tokens: 50 },
      choices: [{ message: { role: 'assistant', content: null, tool_calls: [{ id: 'c3', type: 'function', function: { name: 'submit_deliverable', arguments: JSON.stringify({ summary: '初版实现完成' }) } }] } }],
    }
  })

  const app = await startApp(dataDir, 0)
  try {
    const client = await createClient(app.url)
    await client.action('companyModelConnection', {
      id: 'local-mock', name: 'Mock Gateway', protocol: 'openai',
      baseUrl: mock.url, credentialEnv: '', defaultModel: 'mock-reasoner',
      thinking: true, applyAllRoles: true, liveTest: false,
    })
    const emp = await client.action('companyEmployee', { id: 'dev1', name: '阿远', roleId: 'engineering', concurrency: 1, expected: 0 })
    const overview = await client.get('/api/company')
    const devRole = overview.roles.find((r: { id: string }) => r.id === 'engineering')
    const issued = await client.action('companyIssue', {
      projectId: 'calc-proj', name: '计算模块', goal: '让 answer() 返回 42',
      rootDirectory: repoDir, employees: [{ id: emp.id, revision: 1, roleVersion: devRole.version }],
    })
    await client.action('repo', { repoId: 'app', directory: repoDir, baselineBranch: 'main', expectedRevision: 0 }, 'calc-proj')
    const board0 = await client.get('/api/board?project=calc-proj')
    const member = board0.members[0]
    await client.action('member', {
      id: member.id, name: member.name, roleId: member.role_id, roleVersion: member.role_version,
      concurrency: 1, grants: { app: 'write' },
    }, 'calc-proj')
    await client.action('command', {
      repoId: 'app', id: 'verify', executable: process.execPath, args: ['test.mjs'], directory: '.', timeout: 15000,
    }, 'calc-proj')
    const spec = await client.action('spec', {
      issueId: issued.issueId, description: '修改 src/calc.mjs 使单测通过',
      rules: [{ repoId: 'app', paths: ['src'], anchors: ['contracts/locked.txt'], checks: [{ id: 'verify', version: 1 }] }],
      scenarios: [],
    }, 'calc-proj')
    await client.action('decideSpec', { id: spec.id, digest: spec.digest, approve: true }, 'calc-proj')
    const task = await client.action('task', { issueId: issued.issueId, repoId: 'app', title: '实现 answer' }, 'calc-proj')
    await client.action('run', { taskId: task.id }, 'calc-proj')

    const readyRun = await waitFor(async () => {
      const b = await client.get('/api/board?project=calc-proj')
      return b.runs.find((r: { status: string; attempt: number }) => r.status === 'ready' && r.attempt === 2)
    })

    assert.equal(sawForbiddenRefusal, true, 'locked anchor write should be refused inside tool loop')
    assert.equal(sawRepairFeedback, true, 'attempt 2 should receive failure output automatically')
    assert.equal(readyRun.attempt, 2)
    assert.equal(readyRun.tokens_used, 160, 'attempt 2 token usage should persist on work_runs')
    assert.equal(readyRun.steps_count, 2, 'attempt 2 step count should persist on work_runs')
    const finalBoard = await client.get('/api/board?project=calc-proj')
    assert.equal(finalBoard.usage.runTokens, 380, 'project usage should sum tokens across both attempts')
    const detail = await client.get(`/api/run?project=calc-proj&id=${readyRun.id}`)
    assert.equal(detail.checks[0].passed, 1)
    assert.equal(readFileSync(join(readyRun.workspace, 'contracts/locked.txt'), 'utf8'), 'DO_NOT_TOUCH\n')
  } finally {
    await app.close()
    await mock.close()
    rmSync(root, { recursive: true, force: true })
  }
})

test('v0.3 two-gate auto-pipeline mounts upstream read-only, launches live preview, runs browser smoke check, and syncs to local repos', async () => {
  const root = mkdtempSync(join(tmpdir(), 'harness-v3-pipe-'))
  const dataDir = join(root, 'data')
  const coreDir = join(root, 'core')
  const webDir = join(root, 'web')
  makeRepo(coreDir, { 'api.js': '// placeholder\n', 'check.js': 'process.exit(0)\n' })
  makeRepo(webDir, { 'index.html': '<!-- placeholder -->\n', 'check.js': 'process.exit(0)\n' })

  let webReadUpstream = false

  const mock = await startMockOpenAI((body) => {
    const messages = body.messages as { role: string; content: string | null }[]
    const sys = messages[0]?.content ?? ''
    const user = messages.find(m => m.role === 'user')?.content ?? ''
    const lastTool = [...messages].reverse().find(m => m.role === 'tool')?.content ?? ''

    // 1. PM stateful chat reply
    if (sys.includes('对话成员')) {
      return {
        model: 'mock-chat',
        usage: { total_tokens: 40 },
        choices: [{ message: { role: 'assistant', content: '候选构建已经全部通过验收，可以直接点击下方按钮启动本地预览。' } }],
      }
    }

    // 2. Product plan analysis
    if (user.includes('delivery-analysis/1')) {
      const planJson = JSON.stringify({
        description: '实现 core 接口定义与 web 展示页，web 只读读取 core 接口导出。',
        rules: [
          { repoId: 'core', paths: ['api.js'], anchors: [], checks: [{ id: 'verify', version: 1 }] },
          { repoId: 'web', paths: ['index.html'], anchors: [], checks: [{ id: 'verify', version: 1 }] },
        ],
        scenarios: [],
      })
      return { model: 'mock-plan', usage: { total_tokens: 120 }, choices: [{ message: { role: 'assistant', content: planJson } }] }
    }

    // 3. Engineering run for core
    if (user.includes('工程标识：core')) {
      if (!lastTool) {
        return {
          model: 'mock-dev',
          usage: { total_tokens: 90 },
          choices: [{ message: { role: 'assistant', content: null, tool_calls: [{ id: 'core_w', type: 'function', function: { name: 'write_file', arguments: JSON.stringify({ path: 'api.js', content: 'export const APP_TITLE = "同栈进销存 v3";\n' }) } }] } }],
        }
      }
      return {
        model: 'mock-dev',
        usage: { total_tokens: 40 },
        choices: [{ message: { role: 'assistant', content: null, tool_calls: [{ id: 'core_s', type: 'function', function: { name: 'submit_deliverable', arguments: JSON.stringify({ summary: 'core/api.js 已交付' }) } }] } }],
      }
    }

    // 4. Engineering run for web -> reads _upstream/core/api.js first!
    if (user.includes('工程标识：web')) {
      if (!lastTool) {
        return {
          model: 'mock-dev',
          usage: { total_tokens: 70 },
          choices: [{ message: { role: 'assistant', content: null, tool_calls: [{ id: 'web_r', type: 'function', function: { name: 'read_file', arguments: JSON.stringify({ path: '_upstream/core/api.js' }) } }] } }],
        }
      }
      if (lastTool.includes('同栈进销存 v3')) {
        webReadUpstream = true
        const html = '<!doctype html><html lang="zh-CN"><head><meta charset="utf-8"><title>同栈进销存 v3</title></head><body><main><h1>同栈进销存 v3</h1><p id="status">系统就绪</p></main><script>document.getElementById("status").textContent="前端脚本已运行";</script></body></html>\n'
        return {
          model: 'mock-dev',
          usage: { total_tokens: 110 },
          choices: [{ message: { role: 'assistant', content: null, tool_calls: [{ id: 'web_w', type: 'function', function: { name: 'write_file', arguments: JSON.stringify({ path: 'index.html', content: html }) } }] } }],
        }
      }
      return {
        model: 'mock-dev',
        usage: { total_tokens: 40 },
        choices: [{ message: { role: 'assistant', content: null, tool_calls: [{ id: 'web_s', type: 'function', function: { name: 'submit_deliverable', arguments: JSON.stringify({ summary: 'web/index.html 已按上游常量交付' }) } }] } }],
      }
    }

    return { model: 'mock', choices: [{ message: { role: 'assistant', content: 'ok' } }] }
  })

  const app = await startApp(dataDir, 0)
  try {
    const client = await createClient(app.url)
    await client.action('companyModelConnection', {
      id: 'pipe-mock', name: 'Pipe Mock', protocol: 'openai',
      baseUrl: mock.url, credentialEnv: '', defaultModel: 'mock-reasoner',
      thinking: true, applyAllRoles: true, liveTest: false,
    })
    const pm = await client.action('companyEmployee', { id: 'pm1', name: '周宁', roleId: 'pm', concurrency: 2, expected: 0 })
    const prod = await client.action('companyEmployee', { id: 'prod1', name: '小顾', roleId: 'product', concurrency: 2, expected: 0 })
    const dev = await client.action('companyEmployee', { id: 'dev1', name: '阿远', roleId: 'engineering', concurrency: 2, expected: 0 })
    const overview = await client.get('/api/company')
    const rv = (roleId: string) => overview.roles.find((r: { id: string }) => r.id === roleId).version

    const issued = await client.action('companyIssue', {
      projectId: 'erp-v3', name: '进销存 v3', goal: '交付 core 与 web 并支持预览',
      rootDirectory: root,
      employees: [
        { id: pm.id, revision: 1, roleVersion: rv('pm') },
        { id: prod.id, revision: 1, roleVersion: rv('product') },
        { id: dev.id, revision: 1, roleVersion: rv('engineering') },
      ],
    })
    await client.action('repo', { repoId: 'core', directory: coreDir, baselineBranch: 'main', expectedRevision: 0 }, 'erp-v3')
    await client.action('repo', { repoId: 'web', directory: webDir, baselineBranch: 'main', expectedRevision: 0 }, 'erp-v3')
    await client.action('command', { repoId: 'core', id: 'verify', executable: process.execPath, args: ['check.js'], directory: '.', timeout: 10000 }, 'erp-v3')
    await client.action('command', { repoId: 'web', id: 'verify', executable: process.execPath, args: ['check.js'], directory: '.', timeout: 10000 }, 'erp-v3')

    const b0 = await client.get('/api/board?project=erp-v3')
    const devMember = b0.members.find((m: { name: string }) => m.name === '阿远')
    await client.action('member', {
      id: devMember.id, name: devMember.name, roleId: devMember.role_id, roleVersion: devMember.role_version,
      concurrency: 2, grants: { core: 'write', web: 'write' },
    }, 'erp-v3')

    // Start 2-gate auto pipeline -> Gate 1 proposal appears automatically
    await client.action('startPipeline', { issueId: issued.issueId }, 'erp-v3')
    const pendingProposal = await waitFor(async () => {
      const b = await client.get('/api/board?project=erp-v3')
      return b.proposals.find((p: { status: string }) => p.status === 'pending')
    })

    // Gate 1: one click approveAndDispatch!
    await client.action('approveAndDispatch', { id: pendingProposal.id, digest: pendingProposal.digest }, 'erp-v3')

    // Wait for both core & web to auto-accept and reach Gate 2 (awaiting_release)
    await waitFor(async () => {
      const b = await client.get('/api/board?project=erp-v3')
      return b.pipelines.find((p: { stage: string }) => p.stage === 'awaiting_release')
    })
    assert.equal(webReadUpstream, true, 'downstream web agent must read upstream core code via _upstream/core')

    // Stateful chat: asking to start preview attaches actionable start_preview button!
    await client.action('post', { body: '启动验收版预览' }, 'erp-v3')
    const repliedMsg = await waitFor(async () => {
      const b = await client.get('/api/board?project=erp-v3')
      return b.messages.find((m: { body: string; reply_state: string }) => m.body === '启动验收版预览' && m.reply_state === 'done')
    })
    const chatActions = JSON.parse(repliedMsg.reply_actions)
    assert.ok(chatActions.some((a: { type: string }) => a.type === 'start_preview'), 'PM chat must expose start_preview action')

    // Gate 2: launch live preview and run headless browser smoke check
    const preview = await client.action('startPreview', {}, 'erp-v3')
    assert.equal(preview.running, true)
    assert.ok(preview.url.startsWith('http://127.0.0.1:'))
    const smoke = await runBrowserSmokeCheck(preview.url, { expect: ['同栈进销存 v3'] })
    assert.equal(smoke.ok, true)
    await client.action('stopPreview', {}, 'erp-v3')

    // Sync accepted commits back to user's real local repos!
    const syncRes = await client.action('syncRelease', {}, 'erp-v3')
    assert.equal(syncRes.synced.length, 2)
    assert.ok(readFileSync(join(coreDir, 'api.js'), 'utf8').includes('同栈进销存 v3'))
    assert.ok(readFileSync(join(webDir, 'index.html'), 'utf8').includes('同栈进销存 v3'))
  } finally {
    await app.close()
    await mock.close()
    rmSync(root, { recursive: true, force: true })
  }
})

test('v0.3.1 context compaction, model catalog fetch, and live SSE streaming', async () => {
  // 1. Unit test context compaction preserves initial user prompt & clean tool boundaries
  const bigOutput = 'X'.repeat(3000)
  const msgs: Record<string, unknown>[] = [
    { role: 'user', content: 'initial goal' },
  ]
  for (let i = 0; i < 12; i++) {
    msgs.push({ role: 'assistant', content: `step ${i}`, tool_calls: [{ id: `tc_${i}`, type: 'function', function: { name: 'read_file', arguments: '{}' } }] })
    msgs.push({ role: 'tool', tool_call_id: `tc_${i}`, content: bigOutput })
  }
  const compacted = compactMessagesIfNeeded(msgs, 5000, new Set(['src/app.ts']), false)
  assert.equal(compacted.compacted, true)
  assert.equal(msgs[0].role, 'user')
  assert.equal(msgs[0].content, 'initial goal')
  assert.ok(String(msgs[1].content).includes('src/app.ts'))
  // Must never start a post-summary slice with an orphaned tool message
  for (let i = 1; i < msgs.length; i++) {
    if (msgs[i].role === 'tool') {
      assert.ok(msgs[i - 1].role === 'assistant' || msgs[i - 1].role === 'tool', 'no orphaned tool message after compaction')
    }
  }

  // 2. Integration test: streaming OpenAI SSE + /v1/models + workbench GET /api/events
  const root = mkdtempSync(join(tmpdir(), 'harness-v3-sse-'))
  const dataDir = join(root, 'data')
  const sseMock = createServer(async (req, res) => {
    if (req.method === 'GET' && req.url === '/v1/models') {
      res.writeHead(200, { 'Content-Type': 'application/json' })
      res.end(JSON.stringify({ data: [{ id: 'deepseek-v4-pro' }, { id: 'deepseek-v4.1-flash' }, { id: 'text-embedding-3-small' }] }))
      return
    }
    const chunks: Buffer[] = []
    for await (const c of req) chunks.push(c)
    const body = JSON.parse(Buffer.concat(chunks).toString('utf8'))
    if (body.stream) {
      res.writeHead(200, { 'Content-Type': 'text/event-stream; charset=utf-8' })
      res.write(`data: ${JSON.stringify({ model: 'deepseek-v4.1-flash', choices: [{ delta: { content: '实时' } }] })}\n\n`)
      res.write(`data: ${JSON.stringify({ model: 'deepseek-v4.1-flash', choices: [{ delta: { content: '流式回复成功' } }] })}\n\n`)
      res.write(`data: ${JSON.stringify({ model: 'deepseek-v4.1-flash', choices: [], usage: { total_tokens: 42 } })}\n\n`)
      res.write('data: [DONE]\n\n')
      res.end()
      return
    }
    res.writeHead(200, { 'Content-Type': 'application/json' })
    res.end(JSON.stringify({ model: 'deepseek-v4.1-flash', usage: { total_tokens: 42 }, choices: [{ message: { role: 'assistant', content: 'ok' } }] }))
  })
  await new Promise<void>(done => sseMock.listen(0, '127.0.0.1', () => done()))
  const mockUrl = `http://127.0.0.1:${(sseMock.address() as { port: number }).port}/v1`

  const app = await startApp(dataDir, 0)
  const sseAbort = new AbortController()
  try {
    const html = await (await fetch(app.url + '/')).text()
    const token = html.match(/name="harness-session" content="([0-9a-f]+)"/)?.[1]
    assert.ok(token)
    const client = await createClient(app.url)

    await client.action('companyModelConnection', {
      id: 'ds-stream', name: 'DeepSeek Mock', protocol: 'openai',
      baseUrl: mockUrl, credentialEnv: '', defaultModel: 'deepseek-v4.1-flash',
      thinking: false, applyAllRoles: true, fetchCatalog: false, liveTest: false,
    })
    const catRes = await client.action('companyFetchModels', { id: 'ds-stream' })
    assert.ok(catRes.catalog.some((m: { id: string }) => m.id === 'deepseek-v4-pro'))
    const companyAfter = await client.get('/api/company')
    assert.equal(companyAfter.connections[0].catalog.length, 3)

    await client.action('companyEmployee', { id: 'pm1', name: '周宁', roleId: 'pm', concurrency: 1, expected: 0 })

    // Open SSE stream to /api/events
    const received: Record<string, unknown>[] = []
    const ssePromise = (async () => {
      const resp = await fetch(`${app.url}/api/events?token=${token}&studio=default`, { signal: sseAbort.signal })
      assert.equal(resp.status, 200)
      const reader = resp.body!.getReader()
      const dec = new TextDecoder()
      let buf = ''
      try {
        while (true) {
          const { value, done } = await reader.read()
          if (done) break
          buf += dec.decode(value, { stream: true })
          let idx: number
          while ((idx = buf.indexOf('\n\n')) !== -1) {
            const frame = buf.slice(0, idx)
            buf = buf.slice(idx + 2)
            for (const line of frame.split('\n')) {
              if (line.startsWith('data:')) {
                try { received.push(JSON.parse(line.slice(5).trim())) } catch { /* ignore */ }
              }
            }
          }
        }
      } catch { /* aborted cleanly */ }
    })()

    // Wait briefly for SSE ready frame
    await waitFor(async () => received.find(e => e.studio === 'default'))

    // Send a lobby message and verify reply_delta + reply_done arrive via SSE!
    await client.action('companyMessage', { body: '测试实时流式输出' })
    const doneEv = await waitFor(async () => received.find(e => e.type === 'reply_done' && e.state === 'done'))
    const deltas = received.filter(e => e.type === 'reply_delta').map(e => String(e.chunk)).join('')
    assert.equal(deltas, '实时流式回复成功')
    assert.equal(doneEv.text, '实时流式回复成功')

    sseAbort.abort()
    await ssePromise
  } finally {
    sseAbort.abort()
    await app.close()
    await new Promise<void>(done => { sseMock.closeAllConnections?.(); sseMock.close(() => done()) })
    rmSync(root, { recursive: true, force: true })
  }
})
