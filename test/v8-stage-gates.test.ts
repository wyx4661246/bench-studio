import { test } from 'node:test'
import assert from 'node:assert/strict'
import { createServer } from 'node:http'
import { mkdtempSync, rmSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { startApp } from '../src/server.ts'
import { checkDesignArtifact } from '../src/quality-gates.ts'

test('v0.8 checkDesignArtifact enforces structured architecture sections', () => {
  const shortRes = checkDesignArtifact('# Draft\nToo short.')
  assert.equal(shortRes.ok, false)

  const noHeading = checkDesignArtifact('架构模块划分加上数据表字段设计与接口并发策略说明'.repeat(8))
  assert.equal(noHeading.ok, false)

  const goodDoc = [
    '# 电商核心架构设计',
    '## 模块边界',
    '- `src/server.mjs`: HTTP API 与静态页面服务。',
    '- `src/db.mjs`: SQLite 数据访问层与事务封装。',
    '## 数据模型与状态机',
    '- `orders(id, status, idempotency_key)` 状态流转：待支付 -> 已支付 -> 已发货 -> 已完成 / 已取消。',
    '## 接口契约与并发防超卖',
    '- `POST /api/orders`: 单库事务执行条件扣减 `UPDATE sku SET stock=stock-? WHERE id=? AND stock>=?`。',
  ].join('\n')
  const goodRes = checkDesignArtifact(goodDoc)
  assert.equal(goodRes.ok, true)
  assert.equal(goodRes.matchedSections.length, 3)
})

test('v0.8 Stage Gates: Proposal Peer Review + Auto M0 Design Gate 1.5 (Reject -> Revise -> Approve) + Milestone Gate', async () => {
  const base = mkdtempSync(join(tmpdir(), 'harness-v8-gates-'))
  const dataDir = join(base, 'data')
  const repoDir = join(base, 'shop')

  let sawOwnerDesignFeedback = false
  let designAttempts = 0
  let proposalPeerReviewRan = false
  let designPeerReviewRan = false

  const mockAI = createServer(async (req, res) => {
    const chunks: Buffer[] = []
    for await (const c of req) chunks.push(c)
    const body = JSON.parse(Buffer.concat(chunks).toString('utf8')) as {
      messages: { role: string; content: string | null }[]
    }
    const sys = String(body.messages.find(m => m.role === 'system')?.content ?? '')
    const user = String(body.messages.find(m => m.role === 'user')?.content ?? '')
    const lastTool = [...body.messages].reverse().find(m => m.role === 'tool')

    // 1) Proposal Pre-Gate Peer Review
    if (user.includes('跨角色方案同行评审官')) {
      proposalPeerReviewRan = true
      res.writeHead(200, { 'Content-Type': 'application/json' })
      res.end(JSON.stringify({
        model: 'mock-qa',
        usage: { total_tokens: 45 },
        choices: [{
          message: {
            role: 'assistant',
            content: JSON.stringify({
              verdict: 'changes_requested',
              summary: '方案整体完整，建议在架构设计阶段补齐订单幂等键与库存条件更新说明。',
              findings: [
                { severity: 'high', title: '缺少订单幂等键约束', detail: '重试下单可能导致重复扣减库存，建议在 M0 设计中明确 idempotency_key。' },
              ],
            }),
          },
        }],
      }))
      return
    }

    // 2) Stage 2 Design Peer Review
    if (user.includes('阶段同行评审官')) {
      designPeerReviewRan = true
      const hasIdemp = user.includes('idempotency_key')
      res.writeHead(200, { 'Content-Type': 'application/json' })
      res.end(JSON.stringify({
        model: 'mock-qa',
        usage: { total_tokens: 45 },
        choices: [{
          message: {
            role: 'assistant',
            content: JSON.stringify({
              verdict: hasIdemp ? 'approved' : 'changes_requested',
              summary: hasIdemp ? '已补齐幂等键与防超卖事务约束，建议通过并进入编码。' : '模块与接口清晰，但建议补充订单幂等键设计。',
              findings: hasIdemp ? [] : [
                { severity: 'medium', title: '订单防重提交', detail: '请补充 idempotency_key 唯一索引定义。' },
              ],
            }),
          },
        }],
      }))
      return
    }

    // 3) Independent QA Evaluator (on final build milestone)
    if (sys.includes('独立 QA 验收官') || user.includes('严格对照以下功能验收清单')) {
      res.writeHead(200, { 'Content-Type': 'application/json' })
      res.end(JSON.stringify({
        model: 'mock-qa',
        usage: { total_tokens: 30 },
        choices: [{
          message: {
            role: 'assistant',
            content: JSON.stringify({
              verdict: 'PASS',
              features: [
                { id: 'F-01', status: 'passing', evidence: '商品模块就绪' },
                { id: 'F-02', status: 'passing', evidence: '订单防超卖就绪' },
                { id: 'F-03', status: 'passing', evidence: '登录鉴权就绪' },
                { id: 'F-04', status: 'passing', evidence: '重启持久化就绪' },
              ],
              defects: [],
            }),
          },
        }],
      }))
      return
    }

    // 4) M0: auto-prepended design stage
    if (user.includes('M0 · 架构设计与接口契约')) {
      if (user.includes('idempotency_key')) sawOwnerDesignFeedback = true
      if (!lastTool) {
        designAttempts++
        const extra = user.includes('idempotency_key')
          ? '\n- 订单幂等键：`idempotency_key TEXT UNIQUE`，重复提交直接返回已有订单。'
          : ''
        const doc = [
          '# 淘小铺架构设计与接口契约',
          '## 架构与模块边界',
          '- `src/catalog.mjs`: 商品与多 SKU 检索模块。',
          '- `src/orders.mjs`: 订单创建、取消与库存事务模块。',
          '## 数据模型与状态机',
          '- `skus(id, title, price, stock)` 与 `orders(id, sku_id, qty, status)`。' + extra,
          '## 接口契约与并发策略',
          '- `POST /api/orders`: 单库事务执行条件扣减 `UPDATE skus SET stock=stock-? WHERE id=? AND stock>=?`，未登录返回 401。',
        ].join('\n')
        res.writeHead(200, { 'Content-Type': 'application/json' })
        res.end(JSON.stringify({
          model: 'mock-dev',
          usage: { total_tokens: 60 },
          choices: [{
            message: {
              role: 'assistant',
              content: null,
              tool_calls: [{ id: `m0_w_${designAttempts}`, type: 'function', function: { name: 'write_file', arguments: JSON.stringify({ path: 'docs/02-design.md', content: doc }) } }],
            },
          }],
        }))
        return
      }
      res.writeHead(200, { 'Content-Type': 'application/json' })
      res.end(JSON.stringify({
        model: 'mock-dev',
        usage: { total_tokens: 20 },
        choices: [{ message: { role: 'assistant', content: null, tool_calls: [{ id: `m0_s_${designAttempts}`, type: 'function', function: { name: 'submit_deliverable', arguments: JSON.stringify({ summary: 'docs/02-design.md 完成' }) } }] } }],
      }))
      return
    }

    // 5) M1: first build milestone
    if (user.includes('M1 · 商品底座')) {
      if (!lastTool) {
        res.writeHead(200, { 'Content-Type': 'application/json' })
        res.end(JSON.stringify({
          model: 'mock-dev',
          usage: { total_tokens: 50 },
          choices: [{
            message: {
              role: 'assistant',
              content: null,
              tool_calls: [{ id: 'm1_w', type: 'function', function: { name: 'write_file', arguments: JSON.stringify({ path: 'src/catalog.mjs', content: 'export const skus = [{ id: "sku-1", title: "机械键盘", price: 299, stock: 10 }]\n' }) } }],
            },
          }],
        }))
        return
      }
      res.writeHead(200, { 'Content-Type': 'application/json' })
      res.end(JSON.stringify({
        model: 'mock-dev',
        usage: { total_tokens: 20 },
        choices: [{ message: { role: 'assistant', content: null, tool_calls: [{ id: 'm1_s', type: 'function', function: { name: 'submit_deliverable', arguments: JSON.stringify({ summary: 'M1 完成' }) } }] } }],
      }))
      return
    }

    // 6) M2: final build milestone
    if (user.includes('M2 · 订单交易')) {
      if (!lastTool) {
        res.writeHead(200, { 'Content-Type': 'application/json' })
        res.end(JSON.stringify({
          model: 'mock-dev',
          usage: { total_tokens: 50 },
          choices: [{
            message: {
              role: 'assistant',
              content: null,
              tool_calls: [{ id: 'm2_w', type: 'function', function: { name: 'write_file', arguments: JSON.stringify({ path: 'src/orders.mjs', content: 'import { skus } from "./catalog.mjs"\nexport function createOrder(qty) { return { ok: qty <= skus[0].stock } }\n' }) } }],
            },
          }],
        }))
        return
      }
      res.writeHead(200, { 'Content-Type': 'application/json' })
      res.end(JSON.stringify({
        model: 'mock-dev',
        usage: { total_tokens: 20 },
        choices: [{ message: { role: 'assistant', content: null, tool_calls: [{ id: 'm2_s', type: 'function', function: { name: 'submit_deliverable', arguments: JSON.stringify({ summary: 'M2 完成' }) } }] } }],
      }))
      return
    }

    res.writeHead(200, { 'Content-Type': 'application/json' })
    res.end(JSON.stringify({ model: 'mock', choices: [{ message: { role: 'assistant', content: 'ok' } }] }))
  })
  await new Promise<void>(done => mockAI.listen(0, '127.0.0.1', () => done()))
  const mockUrl = `http://127.0.0.1:${(mockAI.address() as { port: number }).port}/v1`

  const app = await startApp(dataDir, 0)
  try {
    const html = await (await fetch(app.url + '/')).text()
    const token = html.match(/name="harness-session" content="([0-9a-f]+)"/)?.[1]
    assert.ok(token)
    const get = async (p: string) => (await fetch(app.url + p, { headers: { 'x-harness-session': token } })).json()
    let seq = 0
    const act = async (action: string, args: Record<string, unknown>, projectId?: string) => {
      const r = await fetch(app.url + '/api/action', {
        method: 'POST',
        headers: { 'content-type': 'application/json', origin: app.url, 'x-harness-session': token },
        body: JSON.stringify({ action, commandId: `v8-${++seq}`, args, ...(projectId ? { projectId } : {}) }),
      })
      const d = await r.json()
      if (!r.ok) throw new Error(d.error)
      return d
    }

    await act('companyModelConnection', {
      id: 'v8-mock', name: 'V8 Mock', protocol: 'openai',
      baseUrl: mockUrl, credentialEnv: '', defaultModel: 'mock-dev',
      thinking: false, applyAllRoles: true, fetchCatalog: false, liveTest: false,
    })
    const dev = await act('companyEmployee', { id: 'dev1', name: '阿远', roleId: 'engineering', concurrency: 2, expected: 0 })
    const qa = await act('companyEmployee', { id: 'qa1', name: '林清', roleId: 'qa', concurrency: 2, expected: 0 })
    const ov = await get('/api/company')
    const rv = (r: string) => ov.roles.find((x: { id: string }) => x.id === r).version

    const issued = await act('companyIssue', {
      projectId: 'v8-shop', name: '淘小铺电商平台', goal: '按淘宝核心架构开发电商系统',
      rootDirectory: repoDir, autoInitRepo: true, autoPipeline: false,
      employees: [
        { id: dev.id, revision: 1, roleVersion: rv('engineering') },
        { id: qa.id, revision: 1, roleVersion: rv('qa') },
      ],
    })
    // Put pipeline in auto mode + milestone gate mode so proposal peer review triggers automatically
    await act('setGateMode', { issueId: issued.issueId, gateMode: 'milestone' }, 'v8-shop')

    // Propose spec WITHOUT a design milestone (only M1 & M2 build milestones)
    const prop = await act('spec', {
      issueId: issued.issueId,
      description: '淘小铺方案（未手写 design 阶段）',
      rules: [{ repoId: 'app', paths: ['src'], anchors: [], checks: [{ id: 'verify', version: 1 }] }],
      scenarios: [],
      features: [
        { id: 'F-01', title: '商品与 SKU', acceptance: '商品可查询' },
        { id: 'F-02', title: '订单防超卖', acceptance: '库存条件扣减' },
        { id: 'F-03', title: '登录鉴权', acceptance: '未登录返回 401' },
        { id: 'F-04', title: '持久化', acceptance: '重启不丢数据' },
      ],
      milestones: [
        { id: 'M1', title: '商品底座', stageKind: 'build', goal: '实现 src/catalog.mjs', featureIds: ['F-01'] },
        { id: 'M2', title: '订单交易', stageKind: 'build', goal: '实现 src/orders.mjs', featureIds: ['F-02', 'F-03', 'F-04'] },
      ],
    }, 'v8-shop')

    // Wait for automatic Proposal Peer Review to finish before Gate 1!
    const waitUntil = async (pred: (b: Record<string, unknown>) => boolean, label: string) => {
      const deadline = Date.now() + 8000
      let last: Record<string, unknown> | null = null
      while (Date.now() < deadline) {
        const b = await get('/api/board?project=v8-shop')
        last = b
        if (pred(b)) return b
        await new Promise(r => setTimeout(r, 200))
      }
      throw new Error(`Timed out waiting for: ${label} | pipe=${JSON.stringify(last?.pipelines)} | runs=${JSON.stringify((last?.runs as unknown[] ?? []).map((r: any) => ({ id: r.id, status: r.status, detail: r.detail })))}`)
    }

    const preGate1 = await waitUntil(
      b => ((b.stageReviews as { target_kind: string }[]) ?? []).some(r => r.target_kind === 'proposal'),
      'proposal peer review',
    )
    assert.equal(proposalPeerReviewRan, true)
    assert.equal((preGate1.stageReviews as { target_kind: string; verdict: string }[])[0].verdict, 'changes_requested')

    // Gate 1 Approve in 'milestone' mode -> MUST auto-prepend M0 (design) before M1 & M2!
    const approved1 = await act('approveAndDispatch', {
      id: prop.id,
      digest: prop.digest,
      gateMode: 'milestone',
    }, 'v8-shop')
    assert.equal(approved1.gateMode, 'milestone')
    assert.equal(approved1.createdTasks.length, 3, 'Should auto-prepend M0 design before M1 and M2')

    // Wait for M0 design to finish check + peer review and PAUSE at Gate 1.5 (awaiting_design_gate)!
    const atDesignGate = await waitUntil(
      b => (b.pipelines as { stage: string; pending_gate_run_id: string | null }[])[0]?.stage === 'awaiting_design_gate',
      'Gate 1.5 awaiting_design_gate',
    )
    assert.equal(designPeerReviewRan, true)
    const gate15RunId = (atDesignGate.pipelines as { pending_gate_run_id: string }[])[0].pending_gate_run_id
    assert.ok(gate15RunId)
    // Verify M1 has NOT started while paused at Gate 1.5!
    const tasksAtGate15 = atDesignGate.tasks as { id: string; milestone_id: string }[]
    const m1TaskId = tasksAtGate15.find(t => t.milestone_id === 'M1')!.id
    const runsAtGate15 = atDesignGate.runs as { task_id: string }[]
    assert.equal(runsAtGate15.some(r => r.task_id === m1TaskId), false, 'M1 must NOT run before owner approves Gate 1.5')

    // Owner REJECTS Gate 1.5 with specific feedback -> triggers targeted revision of M0!
    const rejected = await act('approveStageGate', {
      runId: gate15RunId,
      approve: false,
      feedback: '请补充订单表幂等键 idempotency_key 唯一索引说明',
    }, 'v8-shop')
    assert.equal(rejected.decision, 'rejected')
    assert.ok(rejected.repairRunId)

    // Wait for revised M0 to pause again at Gate 1.5 with updated peer review = approved!
    const atDesignGateV2 = await waitUntil(
      b => {
        const p = (b.pipelines as { stage: string; pending_gate_run_id: string | null }[])[0]
        return p?.stage === 'awaiting_design_gate' && p.pending_gate_run_id === rejected.repairRunId
      },
      'Revised M0 Gate 1.5',
    )
    assert.equal(sawOwnerDesignFeedback, true, 'Revised M0 run must receive owner Gate 1.5 feedback')
    const designReviews = (atDesignGateV2.stageReviews as { target_kind: string; verdict: string }[]).filter(r => r.target_kind === 'design')
    assert.equal(designReviews.length, 2)
    assert.equal(designReviews[0].verdict, 'approved')

    // Owner APPROVES Gate 1.5 -> unlocks M1, which pauses at awaiting_milestone_gate (since M2 remains)!
    await act('approveStageGate', { runId: rejected.repairRunId, approve: true, note: '架构拍板通过' }, 'v8-shop')

    const atM1Gate = await waitUntil(
      b => (b.pipelines as { stage: string; pending_gate_run_id: string | null }[])[0]?.stage === 'awaiting_milestone_gate',
      'M1 awaiting_milestone_gate',
    )
    const m1GateRunId = (atM1Gate.pipelines as { pending_gate_run_id: string }[])[0].pending_gate_run_id
    assert.ok(m1GateRunId)
    const m2TaskId = tasksAtGate15.find(t => t.milestone_id === 'M2')!.id
    assert.equal((atM1Gate.runs as { task_id: string }[]).some(r => r.task_id === m2TaskId), false, 'M2 must wait until owner approves M1 gate')

    // Owner APPROVES M1 gate -> unlocks final M2 -> reaches Gate 2 (awaiting_release)!
    await act('approveStageGate', { runId: m1GateRunId, approve: true }, 'v8-shop')

    const doneBoard = await waitUntil(
      b => (b.pipelines as { stage: string }[])[0]?.stage === 'awaiting_release',
      'Final Gate 2 awaiting_release',
    )
    assert.equal((doneBoard.pipelines as { stage: string }[])[0].stage, 'awaiting_release')
  } finally {
    await app.close()
    mockAI.close()
    rmSync(base, { recursive: true, force: true })
  }
})
