import assert from 'node:assert/strict'
import { execFileSync } from 'node:child_process'
import { mkdtempSync, mkdirSync, rmSync, writeFileSync } from 'node:fs'
import { createServer } from 'node:http'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import test from 'node:test'
import { probeTargetMockLedger } from '../src/quality-gates.ts'
import { startApp } from '../src/server.ts'

test('v37: internal_temp mock is allowed in early slice S1 (with hit tracking) and hard-blocked at sunset S3 / final slice', async () => {
  const ws = mkdtempSync(join(tmpdir(), 'bench-v37-temp-'))
  mkdirSync(join(ws, 'src'), { recursive: true })
  writeFileSync(join(ws, 'src/order.mjs'), [
    '// TEMP_MOCK(sunset=S3)',
    'export function calcRisk() { return { score: 10, executionMode: "internal_temp_mock" }; }',
  ].join('\n'))

  const srv = createServer((req, res) => {
    if (req.url === '/api/health') {
      res.writeHead(200, { 'Content-Type': 'application/json' })
      res.end(JSON.stringify({
        ok: true,
        integrations: [
          {
            id: 'risk_engine',
            label: '风控评分下游临时桩',
            mode: 'internal_temp_mock',
            scope: 'internal_temp',
            sunsetStage: 'S3',
            isMock: true,
            hitCount: 4,
          },
        ],
      }))
      return
    }
    res.writeHead(404); res.end()
  })
  await new Promise<void>(r => srv.listen(0, '127.0.0.1', () => r()))

  try {
    const port = (srv.address() as { port: number }).port
    const url = `http://127.0.0.1:${port}`

    // Early slice S1: allowed so R&D can decouple & make progress, while tracking hitCount=4 & internalTempCount=1!
    const early = await probeTargetMockLedger(url, ws, { currentStageId: 'S1', isFinalMilestone: false })
    assert.equal(early.ok, true)
    assert.equal(early.internalTempCount, 1)
    assert.equal(early.totalMockHits, 4)
    assert.equal(early.expiredMocks.length, 0)

    // Sunset slice S3 reached: temporary mock has expired and MUST be replaced by real code!
    const atSunset = await probeTargetMockLedger(url, ws, { currentStageId: 'S3', isFinalMilestone: false })
    assert.equal(atSunset.ok, false)
    assert.ok(atSunset.expiredMocks.length >= 2)

    // Final merge slice: any leftover internal_temp mock is always blocked!
    const atFinal = await probeTargetMockLedger(url, ws, { currentStageId: 'S4', isFinalMilestone: true })
    assert.equal(atFinal.ok, false)
    assert.ok(atFinal.expiredMocks.length >= 2)
  } finally {
    srv.closeAllConnections?.()
    await new Promise<void>(r => srv.close(() => r()))
    rmSync(ws, { recursive: true, force: true })
  }
})

test('v37: mocked_pass feature taint separates mock-backed pass from real pass and blocks silent syncRelease until acknowledged', async () => {
  const root = mkdtempSync(join(tmpdir(), 'bench-v37-app-'))
  const repoDir = join(root, 'repo')
  mkdirSync(repoDir, { recursive: true })
  execFileSync('git', ['init'], { cwd: repoDir })
  execFileSync('git', ['config', 'user.email', 'test@bench.local'], { cwd: repoDir })
  execFileSync('git', ['config', 'user.name', 'Bench Test'], { cwd: repoDir })
  writeFileSync(join(repoDir, 'README.md'), '# init\n')
  execFileSync('git', ['add', '.'], { cwd: repoDir })
  execFileSync('git', ['commit', '-m', 'init'], { cwd: repoDir })

  const mockAI = createServer(async (req, res) => {
    let raw = ''
    for await (const chunk of req) raw += chunk
    if (req.url?.endsWith('/models')) {
      res.writeHead(200, { 'Content-Type': 'application/json' })
      res.end(JSON.stringify({ data: [{ id: 'mock-pro' }] }))
      return
    }
    const body = JSON.parse(raw)
    const msgs = body.messages as { role: string; content: string }[]
    const sys = String(msgs[0]?.content ?? '')
    const last = msgs.at(-1)

    // Cold-Start Independent QA: marks F-01 as real 'passing' and F-02 (WeChat Pay without merchant key) as 'mocked_pass'!
    if (sys.includes('独立验收测试评审官')) {
      res.writeHead(200, { 'Content-Type': 'application/json' })
      res.end(JSON.stringify({
        model: 'mock-qa',
        usage: { total_tokens: 50 },
        choices: [{
          message: {
            role: 'assistant',
            content: JSON.stringify({
              verdict: 'PASS',
              features: [
                { id: 'F-01', status: 'passing', evidence: '真实 SQLite 持久化订单' },
                { id: 'F-02', status: 'mocked_pass', evidence: '通过已挂牌 external_sandbox 微信支付沙箱桩验证，待配 WECHAT_MCH_KEY 复测' },
              ],
              defects: [],
            }),
          },
        }],
      }))
      return
    }

    if (last?.role !== 'tool') {
      res.writeHead(200, { 'Content-Type': 'application/json' })
      res.end(JSON.stringify({
        model: 'mock-dev',
        usage: { total_tokens: 60 },
        choices: [{
          message: {
            role: 'assistant',
            content: null,
            tool_calls: [{
              id: 'w1',
              type: 'function',
              function: {
                name: 'write_file',
                arguments: JSON.stringify({ path: 'src/order.mjs', content: 'export const ok = true;\n' }),
              },
            }],
          },
        }],
      }))
      return
    }

    res.writeHead(200, { 'Content-Type': 'application/json' })
    res.end(JSON.stringify({
      model: 'mock-dev',
      usage: { total_tokens: 20 },
      choices: [{
        message: {
          role: 'assistant',
          content: null,
          tool_calls: [{
            id: 's1',
            type: 'function',
            function: { name: 'submit_deliverable', arguments: JSON.stringify({ summary: 'done' }) },
          }],
        },
      }],
    }))
  })
  await new Promise<void>(r => mockAI.listen(0, '127.0.0.1', () => r()))
  const aiPort = (mockAI.address() as { port: number }).port

  const app = await startApp(root, 0)
  try {
    const base = app.url
    const html = await (await fetch(`${base}/`)).text()
    const token = html.match(/name="harness-session"\s+content="([^"]+)"/)?.[1] ?? ''
    const headers = { 'Content-Type': 'application/json', Origin: base, 'X-Harness-Session': token }
    const act = async (action: string, args: Record<string, unknown>, projectId?: string) => {
      const r = await fetch(`${base}/api/action`, {
        method: 'POST',
        headers,
        body: JSON.stringify({ action, args, ...(projectId ? { projectId } : {}), commandId: `c-${Math.random()}` }),
      })
      return { status: r.status, body: await r.json() as Record<string, unknown> }
    }

    await act('companyModelConnection', {
      id: 'mc', name: 'Mock', protocol: 'openai', baseUrl: `http://127.0.0.1:${aiPort}/v1`,
      credentialEnv: '', defaultModel: 'mock-pro', thinking: false, applyAllRoles: true,
    })
    const dev = await act('companyEmployee', { id: 'd1', name: 'Ethan', roleId: 'engineering', concurrency: 2, expected: 0 })
    const qa = await act('companyEmployee', { id: 'q1', name: 'Claire', roleId: 'qa', concurrency: 2, expected: 0 })
    const ov = await (await fetch(`${base}/api/company`, { headers })).json() as { roles: { id: string; version: number }[] }
    const rv = (r: string) => ov.roles.find(x => x.id === r)!.version

    const issued = await act('companyIssue', {
      projectId: 'p-v37', name: 'Taint Guard Shop', goal: '订单与微信收单',
      rootDirectory: repoDir, autoInitRepo: true, autoPipeline: false,
      employees: [
        { id: dev.body.id, revision: 1, roleVersion: rv('engineering') },
        { id: qa.body.id, revision: 1, roleVersion: rv('qa') },
      ],
    })
    const issueId = String(issued.body.issueId)
    const bd0 = await (await fetch(`${base}/api/board?project=p-v37`, { headers })).json() as { repos: { baselineCommit: string }[] }
    const prop = await act('spec', {
      issueId,
      description: '订单与支付',
      rules: [{ repoId: 'app', baseline: bd0.repos[0].baselineCommit, paths: ['src'], anchors: [], checks: [{ repoId: 'app', id: 'verify', version: 1 }] }],
      scenarios: [],
      features: [
        { id: 'F-01', title: '订单持久化', acceptance: 'SQLite 持久化' },
        { id: 'F-02', title: '微信支付收单', acceptance: '微信支付回调' },
      ],
    }, 'p-v37')
    await act('decideSpec', { id: prop.body.id, digest: prop.body.digest, approve: true }, 'p-v37')
    const taskRes = await act('task', { issueId, repoId: 'app', title: 'Build order & pay', stageKind: 'build' }, 'p-v37')
    await act('run', { taskId: taskRes.body.id, autoAccept: true }, 'p-v37')

    // Wait for run to be accepted
    let bd: Record<string, unknown> = {}
    for (let i = 0; i < 40; i++) {
      bd = await (await fetch(`${base}/api/board?project=p-v37`, { headers })).json() as Record<string, unknown>
      const r0 = (bd.runs as { status: string }[])?.[0]
      if (r0?.status === 'accepted') break
      await new Promise(r => setTimeout(r, 150))
    }

    const fs = bd.featureSummary as { total: number; passing: number; mockedPass: number }
    assert.equal(fs.total, 2)
    assert.equal(fs.passing, 1)
    assert.equal(fs.mockedPass, 1)

    // 1) Silent syncRelease MUST be blocked because F-02 is mocked_pass!
    const blockedSync = await act('syncRelease', {}, 'p-v37')
    assert.notEqual(blockedSync.status, 200)
    assert.match(String(blockedSync.body.error || ''), /防带桩静默上线拦截|F-02/)

    // 2) Explicit acknowledgeMockDebt: true succeeds!
    const ackSync = await act('syncRelease', { acknowledgeMockDebt: true }, 'p-v37')
    assert.equal(ackSync.status, 200)
  } finally {
    await app.close()
    mockAI.closeAllConnections?.()
    await new Promise<void>(r => mockAI.close(() => r()))
    rmSync(root, { recursive: true, force: true })
  }
})
