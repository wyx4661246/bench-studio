import test from 'node:test'
import assert from 'node:assert/strict'
import { execFileSync } from 'node:child_process'
import { createServer } from 'node:http'
import { mkdtempSync, mkdirSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { startApp } from '../src/server.ts'
import { classifyModel, enrichCatalog, pickEscalationModel, recommendBindingsForRoles } from '../src/model-tiers.ts'

function git(cwd: string, ...args: string[]) {
  return execFileSync('git', ['-C', cwd, ...args], {
    encoding: 'utf8',
    env: { ...process.env, GIT_OPTIONAL_LOCKS: '0' },
  }).trim()
}

test('v0.5 model tier classifier ranks L3 > L2 > L1 > non_chat and recommends role-appropriate models', () => {
  const catalog = enrichCatalog([
    { id: 'deepseek-asr' },
    { id: 'deepseek-v4.1-flash-1017' },
    { id: 'deepseek-v4.1-flash' },
    { id: 'deepseek-v4-pro' },
    { id: 'deepseek-chat' },
    { id: 'glm-5-turbo' },
    { id: 'claude-sonnet-4-5' },
  ])

  const byId = Object.fromEntries(catalog.map(m => [m.id, m]))
  assert.equal(byId['deepseek-v4-pro'].tier, 'L3')
  assert.equal(byId['deepseek-v4-pro'].reasoning, true)
  assert.equal(byId['claude-sonnet-4-5'].tier, 'L2')
  assert.equal(byId['deepseek-v4.1-flash'].tier, 'L1')
  assert.equal(byId['glm-5-turbo'].tier, 'L1')
  assert.equal(byId['deepseek-asr'].tier, 'non_chat')
  assert.equal(byId['deepseek-asr'].chat, false)
  // Canonical alias should outrank dated snapshot
  assert.ok(byId['deepseek-v4.1-flash'].score > byId['deepseek-v4.1-flash-1017'].score)
  // Catalog must be sorted L3 -> L2 -> L1 -> non_chat
  assert.equal(catalog[0].tier, 'L3')
  assert.equal(catalog.at(-1)?.tier, 'non_chat')

  const recs = recommendBindingsForRoles(catalog, 'deepseek-chat', ['product', 'engineering', 'qa', 'pm', 'ops'])
  const recMap = Object.fromEntries(recs.map(r => [r.roleId, r]))
  assert.equal(recMap.engineering.model, 'deepseek-v4-pro')
  assert.equal(recMap.engineering.thinking, true)
  assert.equal(recMap.product.tier, 'L3')
  assert.equal(recMap.pm.tier, 'L1')
  assert.equal(recMap.pm.model, 'deepseek-v4.1-flash')
  assert.equal(recMap.pm.thinking, false)

  // Escalation from L1 or L2 picks L3
  assert.equal(pickEscalationModel(catalog, 'deepseek-v4.1-flash')?.id, 'deepseek-v4-pro')
  assert.equal(pickEscalationModel(catalog, 'deepseek-v4-pro'), null)

  // A model benchmarked with supportsTools=false gets demoted for engineering
  const noTools = classifyModel('broken-pro', {
    ok: true, ttftMs: 500, supportsTools: false, supportsReasoning: false, testedAt: new Date().toISOString(),
  })
  assert.ok(!noTools.recommendedRoles.includes('engineering'))
})

test('v0.5 benchmark probe, smart auto-bind, and automatic L3 escalation on auto-repair', async () => {
  const root = mkdtempSync(join(tmpdir(), 'harness-v5-tiers-'))
  const dataDir = join(root, 'data')
  const repoDir = join(root, 'repo')
  mkdirSync(join(repoDir, 'src'), { recursive: true })
  git(repoDir, 'init', '-b', 'main')
  writeFileSync(join(repoDir, 'src', 'val.mjs'), 'export const value = 0;\n')
  writeFileSync(join(repoDir, 'check.mjs'), 'import { value } from "./src/val.mjs"; if (value !== 7) { console.error("Need 7"); process.exit(1); }\n')
  git(repoDir, 'add', '-A')
  git(repoDir, '-c', 'user.name=T', '-c', 'user.email=t@t', '-c', 'commit.gpgsign=false', 'commit', '-m', 'init')

  const seenModelsByAttempt: string[] = []
  const mockAI = createServer(async (req, res) => {
    if (req.method === 'GET' && req.url === '/v1/models') {
      res.writeHead(200, { 'Content-Type': 'application/json' })
      res.end(JSON.stringify({ data: [{ id: 'mock-v4-pro' }, { id: 'mock-v4-flash' }, { id: 'mock-tts' }] }))
      return
    }
    const chunks: Buffer[] = []
    for await (const c of req) chunks.push(c)
    const body = JSON.parse(Buffer.concat(chunks).toString('utf8'))
    const model = String(body.model)
    const messages = body.messages as { role: string; content: string | null }[]
    const userText = messages.find(m => m.role === 'user')?.content ?? ''
    const lastTool = [...messages].reverse().find(m => m.role === 'tool')?.content ?? ''

    // Benchmark probe request
    if (userText.includes('ping_check')) {
      res.writeHead(200, { 'Content-Type': 'application/json' })
      res.end(JSON.stringify({
        model,
        usage: { total_tokens: 20 },
        choices: [{
          message: {
            role: 'assistant',
            content: null,
            ...(model.includes('pro') ? { reasoning_content: 'calling ping_check' } : {}),
            tool_calls: [{ id: 'p1', type: 'function', function: { name: 'ping_check', arguments: JSON.stringify({ echo: 'ok' }) } }],
          },
        }],
      }))
      return
    }

    seenModelsByAttempt.push(model)
    if (model === 'mock-v4-flash') {
      // L1 attempt writes wrong value (1) -> triggers outer check failure -> auto-repair escalates to mock-v4-pro!
      if (!lastTool) {
        res.writeHead(200, { 'Content-Type': 'application/json' })
        res.end(JSON.stringify({
          model, usage: { total_tokens: 40 },
          choices: [{ message: { role: 'assistant', content: null, tool_calls: [{ id: 'w1', type: 'function', function: { name: 'write_file', arguments: JSON.stringify({ path: 'src/val.mjs', content: 'export const value = 1;\n' }) } }] } }],
        }))
        return
      }
      res.writeHead(200, { 'Content-Type': 'application/json' })
      res.end(JSON.stringify({
        model, usage: { total_tokens: 20 },
        choices: [{ message: { role: 'assistant', content: null, tool_calls: [{ id: 's1', type: 'function', function: { name: 'submit_deliverable', arguments: JSON.stringify({ summary: 'attempt 1' }) } }] } }],
      }))
      return
    }

    // L3 escalated attempt writes correct value (7)
    if (!lastTool) {
      res.writeHead(200, { 'Content-Type': 'application/json' })
      res.end(JSON.stringify({
        model, usage: { total_tokens: 80 },
        choices: [{ message: { role: 'assistant', content: null, reasoning_content: 'fixing to 7', tool_calls: [{ id: 'w2', type: 'function', function: { name: 'write_file', arguments: JSON.stringify({ path: 'src/val.mjs', content: 'export const value = 7;\n' }) } }] } }],
      }))
      return
    }
    res.writeHead(200, { 'Content-Type': 'application/json' })
    res.end(JSON.stringify({
      model, usage: { total_tokens: 30 },
      choices: [{ message: { role: 'assistant', content: null, tool_calls: [{ id: 's2', type: 'function', function: { name: 'submit_deliverable', arguments: JSON.stringify({ summary: 'L3 fixed value=7' }) } }] } }],
    }))
  })
  await new Promise<void>(done => mockAI.listen(0, '127.0.0.1', () => done()))
  const mockUrl = `http://127.0.0.1:${(mockAI.address() as { port: number }).port}/v1`

  const app = await startApp(dataDir, 0)
  try {
    const html = await (await fetch(app.url + '/')).text()
    const token = html.match(/name="harness-session" content="([0-9a-f]+)"/)?.[1]
    assert.ok(token)
    const headers = { 'x-harness-session': token, 'x-harness-studio': 'default' }
    const get = async (p: string) => { const r = await fetch(app.url + p, { headers }); const d = await r.json(); if (!r.ok) throw new Error(d.error); return d }
    const act = async (action: string, args: Record<string, unknown>, projectId = '') => {
      const r = await fetch(app.url + '/api/action', {
        method: 'POST', headers: { ...headers, 'Content-Type': 'application/json', origin: app.url },
        body: JSON.stringify({ action, commandId: `${action}-${Math.random().toString(36).slice(2)}`, projectId, args }),
      })
      const d = await r.json()
      if (!r.ok) throw new Error(d.error)
      return d
    }

    await act('companyModelConnection', {
      id: 'tier-conn', name: 'Tier Mock', protocol: 'openai',
      baseUrl: mockUrl, credentialEnv: '', defaultModel: 'mock-v4-pro',
      thinking: true, smartBindRoles: true, fetchCatalog: true, liveTest: false,
    })

    // 1. Verify smartBindRoles auto-assigned L3 to engineering & L1 to pm
    const ov1 = await get('/api/company')
    const engRole = ov1.roles.find((r: { id: string }) => r.id === 'engineering')
    const pmRole = ov1.roles.find((r: { id: string }) => r.id === 'pm')
    assert.equal(engRole.bound_model, 'mock-v4-pro')
    assert.equal(engRole.bound_tier, 'L3')
    assert.equal(pmRole.bound_model, 'mock-v4-flash')
    assert.equal(pmRole.bound_tier, 'L1')

    // 2. Run live capability benchmark probe on connection
    const bench = await act('companyBenchmarkModels', { id: 'tier-conn' })
    assert.equal(bench.tested['mock-v4-pro'].ok, true)
    assert.equal(bench.tested['mock-v4-pro'].supportsTools, true)
    assert.equal(bench.tested['mock-v4-pro'].supportsReasoning, true)
    assert.equal(bench.tested['mock-v4-flash'].supportsTools, true)
    assert.equal(bench.tested['mock-v4-flash'].supportsReasoning, false)

    // 3. Deliberately bind engineering to L1 (mock-v4-flash) to test automatic L3 escalation on repair!
    await act('companyRoleModel', { roleId: 'engineering', connectionId: 'tier-conn', model: 'mock-v4-flash', thinking: false, toolProfile: 'scoped_write' })
    const emp = await act('companyEmployee', { id: 'dev1', name: '阿远', roleId: 'engineering', concurrency: 1, expected: 0 })
    const issued = await act('companyIssue', {
      projectId: 'esc-proj', name: 'Escalation Test', goal: 'Set value to 7',
      rootDirectory: repoDir, employees: [{ id: emp.id, revision: 1, roleVersion: engRole.version }],
    })
    await act('repo', { repoId: 'repo', directory: repoDir, baselineBranch: 'main', expectedRevision: 0 }, 'esc-proj')
    const b0 = await get('/api/board?project=esc-proj')
    const devM = b0.members[0]
    await act('member', { id: devM.id, name: devM.name, roleId: devM.role_id, roleVersion: devM.role_version, concurrency: 1, grants: { repo: 'write' } }, 'esc-proj')
    await act('command', { repoId: 'repo', id: 'verify', executable: process.execPath, args: ['check.mjs'], directory: '.', timeout: 10000 }, 'esc-proj')
    const spec = await act('spec', {
      issueId: issued.issueId, description: 'Fix src/val.mjs to export 7',
      rules: [{ repoId: 'repo', paths: ['src'], anchors: [], checks: [{ id: 'verify', version: 1 }] }], scenarios: [],
    }, 'esc-proj')
    await act('approveAndDispatch', { id: spec.id, digest: spec.digest }, 'esc-proj')

    const deadline = Date.now() + 12000
    let acceptedRun: { id: string; attempt: number; status: string } | undefined
    while (Date.now() < deadline) {
      const b = await get('/api/board?project=esc-proj')
      acceptedRun = b.runs.find((r: { status: string; attempt: number }) => r.status === 'accepted' && r.attempt === 2)
      if (acceptedRun) break
      await new Promise(r => setTimeout(r, 150))
    }
    assert.ok(acceptedRun, 'Attempt 2 should auto-escalate to L3 and pass')
    assert.ok(seenModelsByAttempt.includes('mock-v4-flash'), 'Attempt 1 ran on L1')
    assert.ok(seenModelsByAttempt.includes('mock-v4-pro'), 'Attempt 2 escalated automatically to L3')
    const detail = await get(`/api/run?project=esc-proj&id=${acceptedRun.id}`)
    assert.equal(detail.snapshot.model, 'mock-v4-pro')
    assert.equal(detail.snapshot.nativeConnection.thinking, true)
  } finally {
    await app.close()
    await new Promise<void>(done => { mockAI.closeAllConnections?.(); mockAI.close(() => done()) })
    rmSync(root, { recursive: true, force: true })
  }
})
