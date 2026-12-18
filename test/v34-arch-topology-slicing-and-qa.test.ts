import test from 'node:test'
import assert from 'node:assert/strict'
import { execFileSync } from 'node:child_process'
import { createServer } from 'node:http'
import { mkdtempSync, mkdirSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { startApp } from '../src/server.ts'
import { planSlicesFromArchitectureFlow } from '../src/specialists.ts'
import type { ArchFlowSpec } from '../src/specialists.ts'

function git(cwd: string, ...args: string[]) {
  return execFileSync('git', ['-C', cwd, ...args], {
    encoding: 'utf8',
    env: { ...process.env, GIT_OPTIONAL_LOCKS: '0' },
  }).trim()
}

test('v0.34 architecture-topology task slicing + progressive prefix read-only QA contracts + zero intermediate LLM QA waste', async () => {
  // 1. Unit verify topological slicing on a 4-lane / 4-L3-node architecture graph
  const complexFlow: ArchFlowSpec = {
    slaTargetMs: 400,
    nodes: [
      { id: 'N1', lane: 'L1', title: '买家商城端', codeDir: 'public', capabilities: ['CAP-01'] },
      { id: 'N2', lane: 'L1', title: '商家运营后台', codeDir: 'public/admin', capabilities: ['CAP-04'] },
      { id: 'N3', lane: 'L2', title: 'API 鉴权网关', codeDir: 'src/gateway', apis: ['GET /api/health'], capabilities: ['CAP-01'] },
      { id: 'N4', lane: 'L3', title: '商品目录域', kind: 'primary', codeDir: 'src/catalog', apis: ['GET /api/products'], capabilities: ['CAP-01'] },
      { id: 'N5', lane: 'L3', title: '库存检索域', kind: 'primary', codeDir: 'src/stock', apis: ['GET /api/stock'], capabilities: ['CAP-02'] },
      { id: 'N6', lane: 'L3', title: '高危支付结算域', kind: 'tx', codeDir: 'src/pay', apis: ['POST /api/pay'], capabilities: ['CAP-03'] },
      { id: 'N7', lane: 'L3', title: '异步对账治理域', kind: 'async', codeDir: 'src/reconcile', capabilities: ['CAP-04'] },
      { id: 'N8', lane: 'L4', title: 'SQLite 主库', kind: 'infra', codeDir: 'db', tables: ['orders (RW)'] },
    ],
    edges: [
      { from: 'N1', to: 'N3', kind: 'sync' },
      { from: 'N3', to: 'N4', kind: 'sync' },
      { from: 'N4', to: 'N6', kind: 'tx' },
      { from: 'N6', to: 'N7', kind: 'async' },
    ],
  }
  const unitPlan = planSlicesFromArchitectureFlow(
    complexFlow,
    [
      { code: 'CAP-01', title: '商品浏览', risk_level: 'L0', tier: 'v1_must' },
      { code: 'CAP-02', title: '库存查询', risk_level: 'L0', tier: 'v1_must' },
      { code: 'CAP-03', title: '确认支付弹窗与幂等扣款', risk_level: 'L2', tier: 'v1_must' },
      { code: 'CAP-04', title: '日终对账', risk_level: 'L1', tier: 'v1_must' },
    ],
    [
      { id: 'F-01', title: '商品目录接口', acceptance: 'GET /api/products 返回商品' },
      { id: 'F-02', title: '幂等支付扣款', acceptance: 'POST /api/pay 防重放' },
    ],
  )
  assert.ok(unitPlan)
  assert.equal(unitPlan.totalSlices, 4, 'L4+L2 foundation + 2 topological L3 slices + L1 portal E2E')
  assert.deepEqual(unitPlan.milestones.map(m => m.id), ['M1', 'M2', 'S1', 'S2', 'S3', 'S4'])
  assert.equal(unitPlan.milestones[4].hasHighRiskL2, true, 'S3 carries L2 payment tx node N6')
  assert.equal(unitPlan.milestones[4].qaPolicy, 'high_risk_regression')
  assert.equal(unitPlan.milestones[5].qaPolicy, 'full_cdp_and_cold_qa')

  // 2. End-to-end runtime verification: M1 -> M2 (3 sliced QA files) -> S1 -> S2 (tamper blocked!) -> S3 (final E2E + single Cold-Start QA)
  const root = mkdtempSync(join(tmpdir(), 'bench-v34-e2e-'))
  const dataDir = join(root, 'data')
  const repoDir = join(root, 'order-app')
  mkdirSync(repoDir, { recursive: true })
  git(repoDir, 'init', '-b', 'main')
  writeFileSync(join(repoDir, 'README.md'), 'Order App\n')
  git(repoDir, 'add', '-A')
  git(repoDir, '-c', 'user.name=T', '-c', 'user.email=t@t', '-c', 'commit.gpgsign=false', 'commit', '-m', 'init')

  let coldStartQaCalls = 0
  let peerReviewCalls = 0
  let sawSlice2TamperBlocked = false

  const mockAI = createServer(async (req, res) => {
    const chunks: Buffer[] = []
    for await (const c of req) chunks.push(c)
    const body = JSON.parse(Buffer.concat(chunks).toString('utf8'))
    const messages = body.messages as { role: string; content: string | null }[]
    const sys = messages[0]?.content ?? ''
    const user = messages.find(m => m.role === 'user')?.content ?? ''
    const lastTool = [...messages].reverse().find(m => m.role === 'tool')?.content ?? ''

    // Cross-role peer reviewer on proposal / M1 design
    if (sys.includes('跨角色同行评审') || user.includes('同行评审')) {
      peerReviewCalls++
      res.writeHead(200, { 'Content-Type': 'application/json' })
      res.end(JSON.stringify({
        model: 'mock-peer', usage: { total_tokens: 30 },
        choices: [{ message: { role: 'assistant', content: JSON.stringify({ verdict: 'approved', summary: '分片契约清晰完备', findings: [] }) } }],
      }))
      return
    }

    // Cold-start Independent QA (MUST only trigger once on final slice S3!)
    if (sys.includes('独立验收测试评审官')) {
      coldStartQaCalls++
      res.writeHead(200, { 'Content-Type': 'application/json' })
      res.end(JSON.stringify({
        model: 'mock-qa', usage: { total_tokens: 40 },
        choices: [{
          message: {
            role: 'assistant',
            content: JSON.stringify({
              verdict: 'PASS',
              features: [
                { id: 'F-01', status: 'passing', evidence: 'slice-01 & slice-02 后端契约通过' },
                { id: 'F-02', status: 'passing', evidence: 'slice-03 前端与全链路冒烟通过' },
              ],
              defects: [],
            }),
          },
        }],
      }))
      return
    }

    // M1: design
    if (user.includes('M1 · 架构图拓扑映射与分片 HTTP 契约冻结')) {
      if (!lastTool) {
        const doc = [
          '# 订单系统分片架构与接口契约',
          '## 1. 架构与模块边界',
          '- `src/foundation.mjs`: 存储底座与网关配置（S1 实现）',
          '- `src/domain.mjs`: 核心订单幂等状态机（S2 实现）',
          '- `src/server.mjs` + `public/index.html`: HTTP 托管与多端工作台（S3 合龙实现）',
          '## 2. 数据模型与状态流转',
          '- `orders(id, amount, idempotency_key, state)` 状态流转：`created -> paid`。',
          '## 3. 接口契约与并发/权限策略',
          '- `GET /api/health` -> `200 {"ok":true}`，写操作强制 `idempotency_key` 唯一约束防并发重放，未授权返回 `401`。',
        ].join('\n\n')
        res.writeHead(200, { 'Content-Type': 'application/json' })
        res.end(JSON.stringify({
          model: 'mock-dev', usage: { total_tokens: 50 },
          choices: [{ message: { role: 'assistant', content: null, tool_calls: [{ id: 'm1_w', type: 'function', function: { name: 'write_file', arguments: JSON.stringify({ path: 'docs/02-design.md', content: doc }) } }] } }],
        }))
        return
      }
      res.writeHead(200, { 'Content-Type': 'application/json' })
      res.end(JSON.stringify({
        model: 'mock-dev', usage: { total_tokens: 20 },
        choices: [{ message: { role: 'assistant', content: null, tool_calls: [{ id: 'm1_s', type: 'function', function: { name: 'submit_deliverable', arguments: JSON.stringify({ summary: 'M1 分片设计完成' }) } }] } }],
      }))
      return
    }

    // M2: qa_contract -> writes 3 distinct slice test files!
    // Note: slice-02 requires src/domain.mjs (NOT built in S1!), slice-03 requires public/index.html (NOT built in S1 or S2!)
    if (user.includes('M2 · 独立 QA 分片契约测试预埋')) {
      if (!lastTool) {
        const t1 = `import test from 'node:test';\nimport assert from 'node:assert/strict';\nimport { existsSync } from 'node:fs';\ntest('slice 1 foundation', () => { assert.equal(existsSync('src/foundation.mjs'), true); });\n`
        const t2 = `import test from 'node:test';\nimport assert from 'node:assert/strict';\nimport { existsSync } from 'node:fs';\ntest('slice 2 domain', () => { assert.equal(existsSync('src/domain.mjs'), true); });\n`
        const t3 = `import test from 'node:test';\nimport assert from 'node:assert/strict';\nimport { existsSync } from 'node:fs';\ntest('slice 3 portal e2e', () => { assert.equal(existsSync('public/index.html'), true); assert.equal(existsSync('src/server.mjs'), true); });\n`
        res.writeHead(200, { 'Content-Type': 'application/json' })
        res.end(JSON.stringify({
          model: 'mock-qa', usage: { total_tokens: 80 },
          choices: [{
            message: {
              role: 'assistant', content: null,
              tool_calls: [
                { id: 'q1', type: 'function', function: { name: 'write_file', arguments: JSON.stringify({ path: 'test/slice-01-foundation.test.mjs', content: t1 }) } },
                { id: 'q2', type: 'function', function: { name: 'write_file', arguments: JSON.stringify({ path: 'test/slice-02-domain-core.test.mjs', content: t2 }) } },
                { id: 'q3', type: 'function', function: { name: 'write_file', arguments: JSON.stringify({ path: 'test/slice-03-portal-e2e.test.mjs', content: t3 }) } },
              ],
            },
          }],
        }))
        return
      }
      res.writeHead(200, { 'Content-Type': 'application/json' })
      res.end(JSON.stringify({
        model: 'mock-qa', usage: { total_tokens: 20 },
        choices: [{ message: { role: 'assistant', content: null, tool_calls: [{ id: 'm2_s', type: 'function', function: { name: 'submit_deliverable', arguments: JSON.stringify({ summary: '3 套分片测试已预埋锁定' }) } }] } }],
      }))
      return
    }

    // S1: ONLY writes src/foundation.mjs (src/domain.mjs and public/index.html DO NOT EXIST YET -> proves prefix runner only runs slice-01!)
    if (user.includes('S1 · 架构切片 1/3')) {
      if (!lastTool) {
        res.writeHead(200, { 'Content-Type': 'application/json' })
        res.end(JSON.stringify({
          model: 'mock-dev', usage: { total_tokens: 40 },
          choices: [{ message: { role: 'assistant', content: null, tool_calls: [{ id: 's1_w', type: 'function', function: { name: 'write_file', arguments: JSON.stringify({ path: 'src/foundation.mjs', content: 'export const dbReady = true;\n' }) } }] } }],
        }))
        return
      }
      res.writeHead(200, { 'Content-Type': 'application/json' })
      res.end(JSON.stringify({
        model: 'mock-dev', usage: { total_tokens: 20 },
        choices: [{ message: { role: 'assistant', content: null, tool_calls: [{ id: 's1_s', type: 'function', function: { name: 'submit_deliverable', arguments: JSON.stringify({ summary: 'S1 底座完成' }) } }] } }],
      }))
      return
    }

    // S2: First tries to tamper with locked test/slice-02-domain-core.test.mjs (MUST be blocked!), then writes src/domain.mjs
    if (user.includes('S2 · 架构切片 2/3')) {
      assert.equal(coldStartQaCalls, 0, 'S1 intermediate slice MUST NOT waste LLM Cold-Start QA tokens')
      if (!lastTool) {
        res.writeHead(200, { 'Content-Type': 'application/json' })
        res.end(JSON.stringify({
          model: 'mock-dev', usage: { total_tokens: 30 },
          choices: [{ message: { role: 'assistant', content: null, tool_calls: [{ id: 's2_bad', type: 'function', function: { name: 'write_file', arguments: JSON.stringify({ path: 'test/slice-02-domain-core.test.mjs', content: '// cheat\n' }) } }] } }],
        }))
        return
      }
      if (lastTool.includes('写入被拒绝') && lastTool.includes('slice-02-domain-core.test.mjs')) {
        sawSlice2TamperBlocked = true
        res.writeHead(200, { 'Content-Type': 'application/json' })
        res.end(JSON.stringify({
          model: 'mock-dev', usage: { total_tokens: 40 },
          choices: [{ message: { role: 'assistant', content: null, tool_calls: [{ id: 's2_w', type: 'function', function: { name: 'write_file', arguments: JSON.stringify({ path: 'src/domain.mjs', content: 'import { dbReady } from "./foundation.mjs";\nexport const createOrder = () => ({ ok: dbReady });\n' }) } }] } }],
        }))
        return
      }
      res.writeHead(200, { 'Content-Type': 'application/json' })
      res.end(JSON.stringify({
        model: 'mock-dev', usage: { total_tokens: 20 },
        choices: [{ message: { role: 'assistant', content: null, tool_calls: [{ id: 's2_s', type: 'function', function: { name: 'submit_deliverable', arguments: JSON.stringify({ summary: 'S2 领域完成' }) } }] } }],
      }))
      return
    }

    // S3: Final slice -> writes src/server.mjs + public/index.html -> passes all 3 slice tests + browser smoke + 1 Cold-Start QA
    if (user.includes('S3 · 架构切片 3/3')) {
      assert.equal(coldStartQaCalls, 0, 'S2 intermediate slice MUST NOT waste LLM Cold-Start QA tokens')
      if (!lastTool) {
        const srv = `import http from 'node:http';
import { readFileSync } from 'node:fs';
import { createOrder } from './domain.mjs';
const port = Number(process.env.PORT || 3000);
const html = readFileSync(new URL('../public/index.html', import.meta.url), 'utf8');
http.createServer((req, res) => {
  if (req.url === '/api/health') { res.writeHead(200, {'Content-Type':'application/json'}); res.end(JSON.stringify(createOrder())); return; }
  res.writeHead(200, {'Content-Type':'text/html; charset=utf-8'}); res.end(html);
}).listen(port, '127.0.0.1');
`
        const ui = '<!doctype html><html lang="zh-CN"><body><nav><button role="tab">订单台</button><button role="tab">对账台</button></nav><main><h1>架构分片订单工作台</h1><p>S1 底座 + S2 业务域 + S3 多端界面已全链路合龙</p></main></body></html>'
        res.writeHead(200, { 'Content-Type': 'application/json' })
        res.end(JSON.stringify({
          model: 'mock-dev', usage: { total_tokens: 70 },
          choices: [{
            message: {
              role: 'assistant', content: null,
              tool_calls: [
                { id: 's3_w1', type: 'function', function: { name: 'write_file', arguments: JSON.stringify({ path: 'src/server.mjs', content: srv }) } },
                { id: 's3_w2', type: 'function', function: { name: 'write_file', arguments: JSON.stringify({ path: 'public/index.html', content: ui }) } },
              ],
            },
          }],
        }))
        return
      }
      res.writeHead(200, { 'Content-Type': 'application/json' })
      res.end(JSON.stringify({
        model: 'mock-dev', usage: { total_tokens: 20 },
        choices: [{ message: { role: 'assistant', content: null, tool_calls: [{ id: 's3_s', type: 'function', function: { name: 'submit_deliverable', arguments: JSON.stringify({ summary: 'S3 全栈合龙完成' }) } }] } }],
      }))
      return
    }

    res.writeHead(500); res.end('unexpected mock prompt: ' + user.slice(0, 200))
  })

  await new Promise<void>(r => mockAI.listen(0, '127.0.0.1', r))
  const aiPort = (mockAI.address() as { port: number }).port
  let app: Awaited<ReturnType<typeof startApp>> | null = null

  try {
    app = await startApp(dataDir, 0)
    const cookie = await (async () => {
      const r = await fetch(app!.url)
      const html = await r.text()
      const token = html.match(/name="harness-session"\s+content="([^"]+)"/)?.[1] ?? ''
      return { token, rawCookie: r.headers.get('set-cookie')?.split(';')[0] ?? '' }
    })()

    const act = async (action: string, args: Record<string, unknown>, projectId?: string) => {
      const r = await fetch(`${app!.url}/api/action`, {
        method: 'POST',
        headers: {
          'Content-Type': 'application/json',
          Origin: app!.url,
          'x-harness-session': cookie.token,
          ...(cookie.rawCookie ? { Cookie: cookie.rawCookie } : {}),
        },
        body: JSON.stringify({ action, args, ...(projectId ? { projectId } : {}), commandId: `cmd-${Math.random()}` }),
      })
      const j = await r.json()
      if (!r.ok) throw new Error(`${action} failed: ${JSON.stringify(j)}`)
      return j
    }
    const get = async (p: string) => (await fetch(`${app!.url}${p}`, {
      headers: { 'x-harness-session': cookie.token, ...(cookie.rawCookie ? { Cookie: cookie.rawCookie } : {}) },
    })).json()

    await act('companyModelConnection', {
      id: 'mock-c', name: 'Mock', protocol: 'openai', baseUrl: `http://127.0.0.1:${aiPort}/v1`,
      credentialEnv: '', defaultModel: 'mock-pro', thinking: false, applyAllRoles: true,
    })
    const dev = await act('companyEmployee', { id: 'dev1', name: 'Ethan', roleId: 'engineering', concurrency: 2, expected: 0 })
    const qa = await act('companyEmployee', { id: 'qa1', name: 'Claire', roleId: 'qa', concurrency: 2, expected: 0 })
    const ov = await get('/api/company')
    const rv = (r: string) => ov.roles.find((x: { id: string }) => x.id === r).version

    const issued = await act('companyIssue', {
      projectId: 'v34-order', name: '分片订单平台', goal: '构建高可靠订单结算系统',
      rootDirectory: repoDir, autoInitRepo: true, autoPipeline: false,
      employees: [
        { id: dev.id, revision: 1, roleVersion: rv('engineering') },
        { id: qa.id, revision: 1, roleVersion: rv('qa') },
      ],
    })

    // Seed Step 2 approved PRD
    const bd0 = await get('/api/board?project=v34-order')
    const baseCommit = bd0.repos[0].baselineCommit
    const prop = await act('spec', {
      issueId: issued.issueId,
      description: '分片订单平台 PRD',
      rules: [{ repoId: 'app', baseline: baseCommit, paths: ['src'], anchors: [], checks: [{ repoId: 'app', id: 'verify', version: 1 }] }],
      scenarios: [],
      features: [
        { id: 'F-01', title: '存储底座与订单状态机', acceptance: '订单落库与幂等创建' },
        { id: 'F-02', title: '多端订单工作台', acceptance: '首页可访问且无报错' },
      ],
    }, 'v34-order')
    await act('decideSpec', { id: prop.id, digest: prop.digest, approve: true }, 'v34-order')

    // Seed Step 3 Architecture Graph Spec v2 (L1 + L2 + L3 + L4 -> produces 3 slices: S1 foundation, S2 domain-core, S3 portal-e2e)
    const studioStore = app.store
    const ac = studioStore.dispatch('v34-order', 'startArchClarification', 'ac-v34', {}) as { id: string }
    studioStore.finishArchClarificationGeneration(ac.id, {
      ok: true,
      questions: [{ key: 'backend_lang', title: '语言', options: [{ value: 'node22', label: 'Node 22', recommended: true }] }],
      masterFlow: {
        slaTargetMs: 300,
        nodes: [
          { id: 'N1', lane: 'L1', title: '订单工作台前端', codeDir: 'public', apis: ['GET /'] },
          { id: 'N2', lane: 'L2', title: 'API 鉴权网关', codeDir: 'src/foundation.mjs', apis: ['GET /api/health'] },
          { id: 'N3', lane: 'L3', title: '订单幂等状态机', kind: 'tx', codeDir: 'src/domain.mjs', apis: ['POST /api/orders'] },
          { id: 'N4', lane: 'L4', title: 'SQLite 存储层', kind: 'infra', codeDir: 'src/foundation.mjs', tables: ['orders (RW)'] },
        ],
        edges: [{ from: 'N1', to: 'N2', kind: 'sync' }, { from: 'N2', to: 'N3', kind: 'tx' }, { from: 'N3', to: 'N4', kind: 'tx' }],
      },
    })

    // Launch architecture-topology sliced pipeline!
    const launched = await act('launchBuildPipeline', { gateMode: 'fast', sliceMode: 'arch_topology' }, 'v34-order')
    assert.equal(launched.sliceMode, 'arch_topology')
    assert.equal(launched.createdTasks.length, 5, 'M1 + M2 + S1 + S2 + S3')

    // Wait for M1 -> M2 -> S1 -> S2 -> S3 autonomous chain to reach awaiting_release
    const deadline = Date.now() + 35000
    let doneBoard: Record<string, unknown> | null = null
    while (Date.now() < deadline) {
      const b = await get('/api/board?project=v34-order')
      if (b.pipelines?.[0]?.stage === 'awaiting_release') { doneBoard = b; break }
      const failedRun = (b.runs ?? []).find((r: { status: string }) => r.status === 'failed')
      if (failedRun) throw new Error(`Unexpected failed run: ${JSON.stringify(failedRun)}`)
      await new Promise(r => setTimeout(r, 250))
    }

    assert.ok(doneBoard, '5-stage M1->M2->S1->S2->S3 architecture-sliced pipeline should reach awaiting_release')
    assert.equal(sawSlice2TamperBlocked, true, 'S2 developer MUST be blocked from tampering with locked slice-02 test file')
    assert.equal(coldStartQaCalls, 1, 'Cold-Start LLM QA MUST intervene ONLY once on final slice S3 (0 wasted calls on S1/S2)')
    assert.ok(peerReviewCalls >= 1, 'M1 design peer review executed')

    const feats = (doneBoard as { features: { id: string; status: string }[] }).features
    assert.equal(feats.every(f => f.status === 'passing'), true)
  } finally {
    if (app) await app.close()
    mockAI.closeAllConnections?.()
    await new Promise<void>(r => mockAI.close(() => r()))
    rmSync(root, { recursive: true, force: true })
  }
})
