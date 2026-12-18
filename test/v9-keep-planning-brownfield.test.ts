import { test } from 'node:test'
import assert from 'node:assert/strict'
import { createServer } from 'node:http'
import { execFileSync } from 'node:child_process'
import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { startApp } from '../src/server.ts'
import { checkDesignArtifact, detectRepoBrownfield } from '../src/quality-gates.ts'

function initGit(dir: string) {
  execFileSync('git', ['-C', dir, 'init', '-b', 'main'])
  execFileSync('git', ['-C', dir, 'add', '-A'])
  execFileSync('git', ['-C', dir, '-c', 'core.hooksPath=/dev/null', '-c', 'user.name=Test', '-c', 'user.email=test@local.invalid', '-c', 'commit.gpgsign=false', 'commit', '-m', 'init'])
}

test('v0.9 detectRepoBrownfield & brownfield-aware checkDesignArtifact enforce reuse section', () => {
  const base = mkdtempSync(join(tmpdir(), 'harness-v9-bf-'))
  try {
    const emptyRepo = join(base, 'empty')
    mkdirSync(emptyRepo, { recursive: true })
    writeFileSync(join(emptyRepo, '.gitignore'), 'node_modules/\n')
    initGit(emptyRepo)
    const emptyRes = detectRepoBrownfield(emptyRepo)
    assert.equal(emptyRes.isBrownfield, false)

    const legacyRepo = join(base, 'legacy')
    mkdirSync(join(legacyRepo, 'src'), { recursive: true })
    writeFileSync(join(legacyRepo, 'package.json'), '{"name":"legacy-shop"}')
    writeFileSync(join(legacyRepo, 'src/auth.mjs'), 'export function verifyToken() { return true }\n')
    writeFileSync(join(legacyRepo, 'src/db.mjs'), 'export const db = {}\n')
    initGit(legacyRepo)
    const bfRes = detectRepoBrownfield(legacyRepo)
    assert.equal(bfRes.isBrownfield, true)
    assert.equal(bfRes.fileCount, 3)

    const docWithoutReuse = [
      '# 新模块设计',
      '## 架构与模块边界',
      '- `src/orders.mjs`: 负责订单路由。',
      '## 数据模型与状态流转',
      '- `orders(id, status)` 状态机：待支付 -> 已支付 -> 已完成。',
      '## 接口契约与并发策略',
      '- `POST /api/orders` 使用事务条件扣减防超卖，返回统一错误码。',
    ].join('\n')
    assert.equal(checkDesignArtifact(docWithoutReuse, { isBrownfield: false }).ok, true)
    const bfFail = checkDesignArtifact(docWithoutReuse, { isBrownfield: true })
    assert.equal(bfFail.ok, false)
    assert.match(bfFail.summary, /存量代码复用与改动范围/)

    const docWithReuse = docWithoutReuse + '\n## 存量代码复用与改动范围\n- 复用现有 `src/auth.mjs` 鉴权中间件与 `src/db.mjs` 连接池；仅增量修改 `src/orders.mjs`。'
    const bfPass = checkDesignArtifact(docWithReuse, { isBrownfield: true })
    assert.equal(bfPass.ok, true)
  } finally {
    rmSync(base, { recursive: true, force: true })
  }
})

test('v0.9 Keep Planning (reviseProposal v1->v2 with Peer Review) + Brownfield Reuse Enforcement on M0', async () => {
  const base = mkdtempSync(join(tmpdir(), 'harness-v9-e2e-'))
  const dataDir = join(base, 'data')
  const repoDir = join(base, 'legacy-shop')
  mkdirSync(join(repoDir, 'src'), { recursive: true })
  writeFileSync(join(repoDir, 'package.json'), '{"name":"legacy-shop","version":"1.0.0"}\n')
  writeFileSync(join(repoDir, 'src/auth.mjs'), 'export function requireLogin(req) { return Boolean(req.headers.authorization) }\n')
  writeFileSync(join(repoDir, 'src/db.mjs'), 'export function queryStock() { return 10 }\n')
  writeFileSync(join(repoDir, 'src/catalog.mjs'), 'export const products = [{ id: "p1", name: "键盘" }]\n')
  initGit(repoDir)

  let planCalls = 0
  let sawBrownfieldInPlan = false
  let sawPeerReviewInRevision = false
  let sawOwnerFeedbackInRevision = false
  let designCalls = 0

  const mockAI = createServer(async (req, res) => {
    const chunks: Buffer[] = []
    for await (const c of req) chunks.push(c)
    const body = JSON.parse(Buffer.concat(chunks).toString('utf8')) as {
      messages: { role: string; content: string | null }[]
    }
    const user = String(body.messages.find(m => m.role === 'user')?.content ?? '')
    const lastTool = [...body.messages].reverse().find(m => m.role === 'tool')

    // 1) Cross-role Proposal Peer Review (v1 -> changes_requested, v2 -> approved)
    if (user.includes('跨角色方案同行评审官')) {
      const isV2 = user.includes('50 并发争抢 10 库存')
      res.writeHead(200, { 'Content-Type': 'application/json' })
      res.end(JSON.stringify({
        model: 'mock-qa',
        usage: { total_tokens: 40 },
        choices: [{
          message: {
            role: 'assistant',
            content: JSON.stringify({
              verdict: isV2 ? 'approved' : 'changes_requested',
              summary: isV2 ? '提案 v2 已补齐量化并发阈值与存量 auth 复用，建议通过。' : '提案 v1 缺少 50 并发压测量化阈值。',
              findings: isV2 ? [] : [
                { severity: 'high', title: '缺少并发量化阈值', detail: '请在 F-02 中明确 50 并发争抢 10 库存的确定性断言。' },
              ],
            }),
          },
        }],
      }))
      return
    }

    // 2) Stage 2 Design Peer Review
    if (user.includes('阶段同行评审官')) {
      res.writeHead(200, { 'Content-Type': 'application/json' })
      res.end(JSON.stringify({
        model: 'mock-qa',
        usage: { total_tokens: 30 },
        choices: [{
          message: {
            role: 'assistant',
            content: JSON.stringify({ verdict: 'approved', summary: '存量复用清晰，接口契约完备，建议通过。', findings: [] }),
          },
        }],
      }))
      return
    }

    // 3) Product Planner (delivery-analysis/1) -> v1 initial plan, v2 revised plan
    if (user.includes('delivery-analysis/1')) {
      planCalls++
      const pkt = JSON.parse(user) as { context?: { brownfield?: unknown; revisionContext?: unknown } }
      if (pkt.context?.brownfield && user.includes('src/auth.mjs')) sawBrownfieldInPlan = true
      const isRevision = Boolean(pkt.context?.revisionContext)
      if (isRevision) {
        if (user.includes('缺少并发量化阈值')) sawPeerReviewInRevision = true
        if (user.includes('请复用现有 src/auth.mjs')) sawOwnerFeedbackInRevision = true
      }
      const planJson = {
        description: isRevision
          ? '升级版方案 v2：复用现有 src/auth.mjs 与 src/db.mjs，补充 50 并发争抢 10 库存验收标准，增量扩展 src/orders.mjs。'
          : '初版方案 v1：在现有商城上扩展订单交易与防超卖能力。',
        rules: [{ repoId: 'app', paths: ['src', 'docs'], anchors: [], checks: [{ id: 'verify', version: 1 }] }],
        scenarios: [],
        features: [
          { id: 'F-01', title: '复用登录鉴权', acceptance: '复用 src/auth.mjs，未登录返回 401' },
          { id: 'F-02', title: '订单防超卖', acceptance: isRevision ? '50 并发争抢 10 库存时仅 10 单成功，库存最终为 0' : '并发不超卖' },
          { id: 'F-03', title: '商品目录读取', acceptance: '复用 src/catalog.mjs 展示商品' },
          { id: 'F-04', title: '持久化检查', acceptance: '服务重启后数据仍在' },
        ],
        defaultInclusions: [
          { id: 'DI-01', title: '沿用现有登录鉴权', rationale: '存量系统已有 src/auth.mjs', checked: true },
        ],
        milestones: [
          { id: 'M1', title: '增量订单模块', stageKind: 'build', goal: '增量实现 src/orders.mjs', featureIds: ['F-01', 'F-02'] },
          { id: 'M2', title: '目录联调与回归', stageKind: 'build', goal: '联调 src/catalog.mjs 与回归', featureIds: ['F-03', 'F-04'] },
        ],
      }
      res.writeHead(200, { 'Content-Type': 'application/json' })
      res.end(JSON.stringify({
        model: 'mock-pm',
        usage: { total_tokens: 80 },
        choices: [{ message: { role: 'assistant', content: JSON.stringify(planJson) } }],
      }))
      return
    }

    // 4) M0 Design on Brownfield repo: Attempt 1 omits reuse -> auto-rejected! Attempt 2 adds reuse -> pauses at Gate 1.5!
    if (user.includes('M0 · 架构设计与接口契约')) {
      if (!lastTool) {
        designCalls++
        const needsReuse = user.includes('存量代码复用与改动范围') && designCalls >= 2
        const doc = [
          '# 订单服务架构设计',
          '## 架构与模块边界',
          '- `src/orders.mjs`: 订单路由与防超卖交易逻辑。',
          '## 数据模型与状态流转',
          '- `orders(id, sku_id, qty, status)` 状态机：待支付 -> 已支付 -> 已完成。',
          '## 接口契约与并发策略',
          '- `POST /api/orders` 条件扣减防超卖，返回统一错误码。',
          ...(needsReuse ? ['## 存量代码复用与改动范围', '- 复用现有 `src/auth.mjs` 的 `requireLogin` 与 `src/db.mjs` 数据访问层；仅新增 `src/orders.mjs`，不改动 `src/catalog.mjs`。'] : []),
        ].join('\n')
        res.writeHead(200, { 'Content-Type': 'application/json' })
        res.end(JSON.stringify({
          model: 'mock-dev',
          usage: { total_tokens: 60 },
          choices: [{
            message: {
              role: 'assistant',
              content: null,
              tool_calls: [{ id: `d_${designCalls}`, type: 'function', function: { name: 'write_file', arguments: JSON.stringify({ path: 'docs/02-design.md', content: doc }) } }],
            },
          }],
        }))
        return
      }
      res.writeHead(200, { 'Content-Type': 'application/json' })
      res.end(JSON.stringify({
        model: 'mock-dev',
        usage: { total_tokens: 20 },
        choices: [{ message: { role: 'assistant', content: null, tool_calls: [{ id: `ds_${designCalls}`, type: 'function', function: { name: 'submit_deliverable', arguments: JSON.stringify({ summary: 'docs/02-design.md 提交' }) } }] } }],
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
        body: JSON.stringify({ action, commandId: `v9-${++seq}`, args, ...(projectId ? { projectId } : {}) }),
      })
      const d = await r.json()
      if (!r.ok) throw new Error(d.error)
      return d
    }

    await act('companyModelConnection', {
      id: 'v9-mock', name: 'V9 Mock', protocol: 'openai',
      baseUrl: mockUrl, credentialEnv: '', defaultModel: 'mock-dev',
      thinking: false, applyAllRoles: true, fetchCatalog: false, liveTest: false,
    })
    const prod = await act('companyEmployee', { id: 'prod1', name: '小顾', roleId: 'product', concurrency: 2, expected: 0 })
    const dev = await act('companyEmployee', { id: 'dev1', name: '阿远', roleId: 'engineering', concurrency: 2, expected: 0 })
    const qa = await act('companyEmployee', { id: 'qa1', name: '林清', roleId: 'qa', concurrency: 2, expected: 0 })
    const ov = await get('/api/company')
    const rv = (r: string) => ov.roles.find((x: { id: string }) => x.id === r).version

    await act('companyIssue', {
      projectId: 'v9-bf', name: '存量商城升级', goal: '在现有商城上扩展订单交易与防超卖',
      rootDirectory: repoDir, autoInitRepo: true, autoPipeline: true, gateMode: 'standard',
      employees: [
        { id: prod.id, revision: 1, roleVersion: rv('product') },
        { id: dev.id, revision: 1, roleVersion: rv('engineering') },
        { id: qa.id, revision: 1, roleVersion: rv('qa') },
      ],
    })

    const waitUntil = async (pred: (b: Record<string, unknown>) => boolean, label: string) => {
      const deadline = Date.now() + 12000
      let last: Record<string, unknown> | null = null
      while (Date.now() < deadline) {
        const b = await get('/api/board?project=v9-bf')
        last = b
        if (pred(b)) return b
        await new Promise(r => setTimeout(r, 200))
      }
      throw new Error(`Timed out waiting for ${label} | pipe=${JSON.stringify(last?.pipelines)} | proposals=${JSON.stringify((last?.proposals as any[] ?? []).map(p => ({ ord: p.ordinal, st: p.status })))} | runs=${JSON.stringify((last?.runs as any[] ?? []).map(r => ({ st: r.status, d: r.detail })))}`)
    }

    // 1) Wait for Proposal v1 + automatic QA peer review!
    const b1 = await waitUntil(
      b => ((b.proposals as { ordinal: number; status: string }[]) ?? []).some(p => p.ordinal === 1 && p.status === 'pending')
        && ((b.stageReviews as { target_kind: string }[]) ?? []).some(r => r.target_kind === 'proposal'),
      'Proposal v1 + Peer Review',
    )
    assert.equal(sawBrownfieldInPlan, true, 'Planner must receive brownfield file list for existing repo')
    const propV1 = (b1.proposals as { id: string; ordinal: number; digest: string }[]).find(p => p.ordinal === 1)!

    // 2) Keep Planning: Owner clicks reviseProposal (absorbing QA findings + owner feedback) -> triggers v2 without coding!
    const revRes = await act('reviseProposal', {
      id: propV1.id,
      includePeerReviews: true,
      feedback: '请复用现有 src/auth.mjs，不要重写登录模块',
    }, 'v9-bf')
    assert.equal(revRes.nextOrdinal, 2)
    assert.equal(revRes.includedReviewCount, 1)

    // Wait for Proposal v2 + fresh QA re-review (approved)!
    const b2 = await waitUntil(
      b => {
        const v2 = ((b.proposals as { id: string; ordinal: number; status: string }[]) ?? []).find(p => p.ordinal === 2 && p.status === 'pending')
        if (!v2) return false
        return ((b.stageReviews as { target_kind: string; target_id: string; verdict: string }[]) ?? [])
          .some(r => r.target_kind === 'proposal' && r.target_id === v2.id && r.verdict === 'approved')
      },
      'Proposal v2 + approved Peer Review',
    )
    assert.equal(planCalls, 2)
    assert.equal(sawPeerReviewInRevision, true, 'Revision prompt must contain QA peer review findings')
    assert.equal(sawOwnerFeedbackInRevision, true, 'Revision prompt must contain owner feedback')
    assert.equal((b2.runs as unknown[]).length, 0, 'Keep Planning must NOT start any coding runs before approval')

    // 3) Approve Proposal v2 -> M0 design runs on brownfield repo: Attempt 1 rejected for missing reuse, Attempt 2 auto-repairs & pauses at Gate 1.5!
    const propV2 = (b2.proposals as { id: string; ordinal: number; digest: string }[]).find(p => p.ordinal === 2)!
    await act('approveAndDispatch', { id: propV2.id, digest: propV2.digest, gateMode: 'standard' }, 'v9-bf')

    const bGate15 = await waitUntil(
      b => (b.pipelines as { stage: string }[])[0]?.stage === 'awaiting_design_gate',
      'Brownfield M0 Gate 1.5 after auto-repair',
    )
    assert.equal(designCalls, 2, 'Attempt 1 missing reuse section must be rejected & auto-repaired on Attempt 2')
    const failedRun = (bGate15.runs as { status: string; detail: string }[]).find(r => r.status === 'failed')
    assert.ok(failedRun && failedRun.detail.includes('存量代码复用与改动范围'))
  } finally {
    await app.close()
    mockAI.close()
    rmSync(base, { recursive: true, force: true })
  }
})
