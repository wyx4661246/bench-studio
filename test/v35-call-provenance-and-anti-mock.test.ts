import assert from 'node:assert/strict'
import { execFileSync } from 'node:child_process'
import { mkdtempSync, mkdirSync, rmSync, writeFileSync } from 'node:fs'
import { createServer } from 'node:http'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import test from 'node:test'
import { classifyConnectionProvenance } from '../src/agent-loop.ts'
import { runAntiStubGate } from '../src/quality-gates.ts'
import { startApp } from '../src/server.ts'

test('v35: classifyConnectionProvenance distinguishes real remote LLM, local Ollama, and loopback/mock endpoints', () => {
  const real = classifyConnectionProvenance({
    protocol: 'openai',
    baseUrl: 'https://api.shuaiapi.com/v1',
    model: 'deepseek-v4-pro',
    returnedModel: 'deepseek-v4-pro',
  })
  assert.equal(real.callKind, 'real_remote_llm')
  assert.equal(real.isMockOrLoopback, false)
  assert.equal(real.endpointHost, 'api.shuaiapi.com')

  const ollama = classifyConnectionProvenance({
    protocol: 'ollama',
    baseUrl: 'http://127.0.0.1:11434',
    model: 'qwen2.5-coder:14b',
  })
  assert.equal(ollama.callKind, 'local_ollama')
  assert.equal(ollama.isMockOrLoopback, false)

  const loopbackMock = classifyConnectionProvenance({
    protocol: 'openai',
    baseUrl: 'http://127.0.0.1:54321/v1',
    model: 'deepseek-v4-pro',
  })
  assert.equal(loopbackMock.callKind, 'loopback_or_mock')
  assert.equal(loopbackMock.isMockOrLoopback, true)
  assert.ok(loopbackMock.warning?.includes('本地回环'))

  const namedMock = classifyConnectionProvenance({
    protocol: 'openai',
    baseUrl: 'https://gateway.example.com/v1',
    model: 'gpt-4o',
    returnedModel: 'mock-gpt-4o',
  })
  assert.equal(namedMock.callKind, 'loopback_or_mock')
  assert.equal(namedMock.isMockOrLoopback, true)
})

test('v35: anti-stub gate catches deceptive fake auth tokens and leftover mock implementation comments', () => {
  const repoDir = mkdtempSync(join(tmpdir(), 'bench-v35-stub-'))
  try {
    execFileSync('git', ['init'], { cwd: repoDir })
    execFileSync('git', ['config', 'user.email', 'test@bench.local'], { cwd: repoDir })
    execFileSync('git', ['config', 'user.name', 'Bench Test'], { cwd: repoDir })
    writeFileSync(join(repoDir, 'README.md'), '# base\n')
    execFileSync('git', ['add', '.'], { cwd: repoDir })
    execFileSync('git', ['commit', '-m', 'base'], { cwd: repoDir })
    const base = execFileSync('git', ['rev-parse', 'HEAD'], { cwd: repoDir, encoding: 'utf8' }).trim()

    mkdirSync(join(repoDir, 'src'), { recursive: true })
    writeFileSync(join(repoDir, 'src/auth.mjs'), [
      '// mock implementation for quick pass',
      'export function issueToken() { return "mock-jwt-token"; }',
    ].join('\n'))
    execFileSync('git', ['add', '.'], { cwd: repoDir })
    execFileSync('git', ['commit', '-m', 'deceptive mock'], { cwd: repoDir })
    const head = execFileSync('git', ['rev-parse', 'HEAD'], { cwd: repoDir, encoding: 'utf8' }).trim()

    const report = runAntiStubGate(repoDir, base, head)
    assert.equal(report.ok, false)
    assert.ok(report.violations.length >= 2)
  } finally {
    rmSync(repoDir, { recursive: true, force: true })
  }
})

test('v35: launchBuildPipeline disallowMock blocks loopback mock servers and board exposes connectionProvenance', async () => {
  const root = mkdtempSync(join(tmpdir(), 'bench-v35-app-'))
  const repoDir = join(root, 'repo')
  mkdirSync(repoDir, { recursive: true })
  execFileSync('git', ['init'], { cwd: repoDir })
  execFileSync('git', ['config', 'user.email', 'test@bench.local'], { cwd: repoDir })
  execFileSync('git', ['config', 'user.name', 'Bench Test'], { cwd: repoDir })
  writeFileSync(join(repoDir, 'README.md'), '# test\n')
  execFileSync('git', ['add', '.'], { cwd: repoDir })
  execFileSync('git', ['commit', '-m', 'init'], { cwd: repoDir })

  const dummySrv = createServer((req, res) => {
    res.writeHead(200, { 'Content-Type': 'application/json' })
    res.end(JSON.stringify({ data: [{ id: 'deepseek-v4-pro' }] }))
  })
  await new Promise<void>(r => dummySrv.listen(0, '127.0.0.1', () => r()))
  const dummyPort = (dummySrv.address() as { port: number }).port

  process.env.V35_TEST_KEY = 'sk-test-v35'
  const app = await startApp(root, 0)
  try {
    const base = app.url
    const html = await (await fetch(`${base}/`)).text()
    const token = html.match(/name="harness-session"\s+content="([^"]+)"/)?.[1] ?? html.match(/content="([0-9a-f]{64})"/)?.[1] ?? ''
    const headers = {
      'Content-Type': 'application/json',
      Origin: base,
      'X-Harness-Session': token,
    }
    const act = async (action: string, args: Record<string, unknown>, projectId?: string) => {
      const r = await fetch(`${base}/api/action`, {
        method: 'POST',
        headers,
        body: JSON.stringify({
          action,
          commandId: `cmd-${Date.now()}-${Math.floor(Math.random() * 100000)}`,
          args,
          ...(projectId ? { projectId } : {}),
        }),
      })
      return { status: r.status, body: await r.json() as Record<string, unknown> }
    }

    await act('companyModelConnection', {
      id: 'local-mock',
      name: 'Local Loopback Mock',
      protocol: 'openai',
      baseUrl: `http://127.0.0.1:${dummyPort}/v1`,
      credentialEnv: 'V35_TEST_KEY',
      defaultModel: 'deepseek-v4-pro',
      thinking: false,
      applyAllRoles: true,
    })
    const devRes = await act('companyEmployee', { id: 'dev1', name: 'Ethan', roleId: 'engineering', concurrency: 2, expected: 0 })
    const qaRes = await act('companyEmployee', { id: 'qa1', name: 'Claire', roleId: 'qa', concurrency: 2, expected: 0 })
    const ov = await (await fetch(`${base}/api/company`, { headers })).json() as { roles: { id: string; version: number }[] }
    const rv = (r: string) => ov.roles.find(x => x.id === r)!.version

    const issued = await act('companyIssue', {
      projectId: 'p-v35',
      name: 'Provenance Guard Project',
      goal: '验证禁止 Mock 真实调用保护',
      rootDirectory: repoDir,
      autoInitRepo: true,
      autoPipeline: false,
      employees: [
        { id: devRes.body.id, revision: 1, roleVersion: rv('engineering') },
        { id: qaRes.body.id, revision: 1, roleVersion: rv('qa') },
      ],
    })
    assert.equal(issued.status, 200)

    const board = await (await fetch(`${base}/api/board?project=p-v35`, { headers })).json() as Record<string, unknown>
    const prov = board.connectionProvenance as { callKind: string; isMockOrLoopback: boolean }
    assert.equal(prov.callKind, 'loopback_or_mock')
    assert.equal(prov.isMockOrLoopback, true)

    const issueId = String(issued.body.issueId)
    const repoBase = ((board.repos as { baselineCommit: string }[])[0]).baselineCommit
    const propRes = await act('spec', {
      issueId,
      description: '最小契约提案用于校验禁止 Mock 拦截策略',
      rules: [{ repoId: 'app', baseline: repoBase, paths: ['docs', 'src', 'test'], anchors: [], checks: [{ repoId: 'app', id: 'verify', version: 1 }] }],
      scenarios: [],
      features: [{ id: 'F-01', title: '健康检查', acceptance: 'GET /api/health 返回 200' }],
    }, 'p-v35')
    assert.equal(propRes.status, 200)

    const blocked = await act('launchBuildPipeline', {
      issueId,
      disallowMock: true,
    }, 'p-v35')
    assert.notEqual(blocked.status, 200)
    assert.match(String(blocked.body.error || ''), /禁止 Mock|本地回环/)
  } finally {
    await app.close()
    dummySrv.closeAllConnections?.()
    await new Promise<void>(r => dummySrv.close(() => r()))
    rmSync(root, { recursive: true, force: true })
  }
})
