import test from 'node:test'
import assert from 'node:assert/strict'
import { execFileSync } from 'node:child_process'
import { createServer } from 'node:http'
import { existsSync, mkdtempSync, mkdirSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { renderRichCard, renderRoleSwitcher } from '../src/ui/ui-kit.js'
import { UI_PRIMITIVE_CATALOG, readCanonicalUiKitCss } from '../src/ui-kit.ts'
import { discoverSkills } from '../src/skills-loader.ts'
import { analyzeReferenceRepoBlueprint } from '../src/repo-teardown.ts'
import { planVerticalStorySlices } from '../src/specialists.ts'
import type { ArchFlowSpec } from '../src/specialists.ts'
import { checkDesignArtifact, checkQaContractDepth } from '../src/quality-gates.ts'
import { startApp } from '../src/server.ts'
import { TeamStore } from '../src/team-store.ts'
import type { Snapshot } from '../src/team-store.ts'

function git(cwd: string, ...args: string[]) {
  return execFileSync('git', ['-C', cwd, ...args], {
    encoding: 'utf8',
    env: { ...process.env, GIT_OPTIONAL_LOCKS: '0' },
  }).trim()
}

test('v0.43 sedimented Generative Rich Business Cards, 4-Col Icon-Rail CSS & Deep Builtin Skills', () => {
  const css = readCanonicalUiKitCss()
  assert.match(css, /\.ds-shell-iconrail\b/)
  assert.match(css, /\.ds-rich-card\b/)
  assert.match(css, /\.ds-card-confirm\b/)
  assert.match(css, /\.ds-trace-strip\b/)
  assert.match(css, /\.ds-note-internal\b/)
  assert.ok(UI_PRIMITIVE_CATALOG.some(r => r.id === 'generative-rich-cards'))
  assert.ok(UI_PRIMITIVE_CATALOG.some(r => r.id === 'compact-iconrail-and-roles'))

  const entityHtml = renderRichCard({
    type: 'entity',
    title: '订单核验 #ORD-9981 <script>evil()</script>',
    status: '已发货',
    statusTone: 'success',
    fields: [
      { label: '订单编号', value: 'ORD-9981', mono: true },
      { label: '实付金额', value: '¥1,299.00', mono: true },
    ],
  })
  assert.match(entityHtml, /data-rich-card="entity"/)
  assert.doesNotMatch(entityHtml, /<script>/)
  assert.match(entityHtml, /ORD-9981/)

  const confirmHtml = renderRichCard({
    type: 'confirm',
    title: '确认执行退款冲正',
    actionId: 'refund_order',
    actionToken: 'act_tok_8821',
    impact: '原路退回 ¥1,299.00',
    danger: true,
  })
  assert.match(confirmHtml, /data-rich-card="confirm"/)
  assert.match(confirmHtml, /data-action-token="act_tok_8821"/)
  assert.match(confirmHtml, /ds-btn-danger-solid/)

  const stepsHtml = renderRichCard({
    type: 'steps',
    title: '排障执行进度',
    steps: [
      { title: '前置实体查库核验', state: 'done', detail: '1.2ms 命中真实订单' },
      { title: '等待负责人二次确认', state: 'active' },
    ],
  })
  assert.match(stepsHtml, /data-rich-card="steps"/)
  assert.match(stepsHtml, /data-step-state="done"/)

  const traceHtml = renderRichCard({
    type: 'trace',
    title: '混合检索与生成链路',
    executionSource: 'real_api',
    spans: [
      { name: 'entity_guard', durationMs: 2 },
      { name: 'fts5_bm25', durationMs: 9 },
      { name: 'llm_synthesis', durationMs: 380 },
    ],
  })
  assert.match(traceHtml, /data-rich-card="trace"/)
  assert.match(traceHtml, /391 ms/)
  assert.doesNotMatch(traceHtml, /style=/)

  const noteHtml = renderRichCard({
    type: 'internal_note',
    author: 'Loop-Breaker 自动交接摘要',
    body: '连续 **2** 轮未解决，已锁定 `version=3` 转人工接管',
  })
  assert.match(noteHtml, /data-rich-card="internal_note"/)
  assert.match(noteHtml, /<strong>2<\/strong>/)

  const roleHtml = renderRoleSwitcher(
    [{ id: 'customer', label: '端用户' }, { id: 'agent', label: '一线坐席' }, { id: 'admin', label: '运营主管' }],
    'agent',
  )
  assert.match(roleHtml, /data-role-switch="agent" aria-pressed="true"/)

  const skills = discoverSkills(undefined, false).map(s => s.name)
  assert.ok(skills.includes('deep-domain-guards-and-state'))
  assert.ok(skills.includes('cost-shield-and-multi-role-sandbox'))
})

test('v0.43 Adaptive Sub-Slicing + 4D Deep Design Gate + Adversarial QA Depth Gate', () => {
  const heavyFlow: ArchFlowSpec = {
    slaTargetMs: 600,
    nodes: [
      { id: 'L1-A', lane: 'L1', title: '宿主交易与智能助手门户', capabilities: ['CAP-01', 'CAP-02'] },
      { id: 'L1-B', lane: 'L1', title: '四栏协同处理工作台', capabilities: ['CAP-03'] },
      { id: 'L2-GW', lane: 'L2', title: '四层成本盾与鉴权网关', apis: ['GET /api/health', 'POST /api/v1/auth/sandbox-switch'] },
      { id: 'L3-RET', lane: 'L3', title: 'FTS5 混合检索领域内核', kind: 'primary', apis: ['POST /api/v1/search'] },
      { id: 'L3-GRD', lane: 'L3', title: '前置实体防幻觉与未决熔断状态机', kind: 'risk', apis: ['POST /api/v1/sessions/turn'] },
      { id: 'L3-TX', lane: 'L3', title: '乐观锁接管与两步幂等变更引擎', kind: 'tx', apis: ['POST /api/v1/orders/refund'] },
      { id: 'L3-WB', lane: 'L3', title: '协同队列与交接包引擎', kind: 'tx', apis: ['POST /api/v1/tickets/claim'] },
      { id: 'L4-DB', lane: 'L4', title: 'SQLite WAL + FTS5 存储', tables: ['orders', 'sessions', 'documents_fts'] },
    ],
    edges: [
      { from: 'L1-A', to: 'L3-RET', kind: 'sync' },
      { from: 'L1-A', to: 'L3-GRD', kind: 'sync' },
      { from: 'L1-A', to: 'L3-TX', kind: 'tx' },
      { from: 'L1-B', to: 'L3-WB', kind: 'tx' },
    ],
  }

  const plan = planVerticalStorySlices(
    heavyFlow,
    [
      { code: 'CAP-01', title: 'FTS5 混合检索', tier: 'v1_must', risk_level: 'L1' },
      { code: 'CAP-02', title: '防幻觉卫兵与两步退款确认卡', tier: 'v1_must', risk_level: 'L2' },
      { code: 'CAP-03', title: '乐观锁坐席抢单与内部便签', tier: 'v1_must', risk_level: 'L2' },
    ],
    [
      { id: 'F-01', title: '宿主订单检索与 FTS5 问答', acceptance: 'BM25 倒排检索命中' },
      { id: 'F-02', title: '虚构订单号前置防幻觉拒答', acceptance: '查无此单 0 编造' },
      { id: 'F-03', title: '连续 2 轮未决熔断升级', acceptance: 'unresolved_streak >= 2 自动升级' },
      { id: 'F-04', title: '退款 action_token 二次确认富卡片', acceptance: '渲染 confirm 富卡片并幂等执行' },
      { id: 'F-05', title: '协同工作台 version 乐观锁接管', acceptance: '过期版本返回 409 Conflict' },
    ],
    { repoId: 'app', isZeroDep: true },
  )

  assert.ok(plan)
  assert.equal(plan.deepMode, true)
  const us1Report = plan.storyComplexityReport[0]
  assert.equal(us1Report.subSliceCount, 3, 'Heavy portal with 3 domain engines splits into US1.1 + US1.2 + US1.3')
  assert.deepEqual(us1Report.subSliceCodes, ['US1.1', 'US1.2', 'US1.3'])
  assert.equal(plan.milestones[0].deepContract, true, 'M1 enables 4D deep engineering contract')
  assert.equal(plan.milestones[1].adversarialQaDepth, true, 'M2 enables adversarial QA depth gate')
  assert.ok(plan.milestones.some(m => m.ownedFiles?.includes('src/domains/us1-engine.mjs')))
  assert.ok(plan.milestones.some(m => m.ownedFiles?.includes('src/guards/us1-guards.mjs')))
  assert.ok(plan.milestones.some(m => m.ownedFiles?.includes('public/cards/cards-us1.js')))

  // 4D Deep Design Gate
  const shallowDesign = [
    '# 简单架构设计',
    '## 架构与模块',
    '- 单文件 src/server.mjs 处理一切请求。',
    '## 数据表',
    '- orders(id, status) 简单表结构。',
    '## 接口',
    '- GET /api/orders 返回 200 JSON 列表，未登录返回 401。' + '补充字数保证超过基础阈值。'.repeat(18),
  ].join('\n')
  assert.equal(checkDesignArtifact(shallowDesign).ok, true, 'Legacy default mode remains backward-compatible')
  const shallowDeepCheck = checkDesignArtifact(shallowDesign, { requireDeepContract: true })
  assert.equal(shallowDeepCheck.ok, false, 'Deep mode MUST block shallow design lacking 4D deep tables')

  const deepDesign = [
    '# 全栈四维深度实现契约',
    '## 1. 模块化领域与卫兵目录拓扑',
    '- `src/domains/us1-engine.mjs` 领域内核、`src/guards/us1-guards.mjs` 前置卫兵、`public/cards/cards-us1.js` 卡片组件。',
    '## 2. 数据模型、状态机熔断与乐观版本锁',
    '- `sessions(id, state, unresolved_streak, version)`：前置 DB 防幻觉核验；连续 2 轮未决触发 Loop-Breaker 熔断；并发更新校验 `version` 乐观锁冲突返回 `409 Conflict`；高危变更校验 `action_token` 幂等。',
    '## 3. 接口契约与生成式富业务卡片载荷',
    '- 响应统一包含 `cards: [{ type: "entity" | "confirm", actionToken }]`，前端对接 `renderRichCard(card)`。',
    '## 4. 原生倒排索引与规模化业务种子',
    '- 建立 SQLite `USING fts5` BM25 全文倒排索引，由 `src/seed.mjs` 幂等写入多品类真实业务种子。',
  ].join('\n')
  const deepOk = checkDesignArtifact(deepDesign, { requireDeepContract: true })
  assert.equal(deepOk.ok, true, deepOk.summary)
  assert.equal(deepOk.deepDimensions?.matched.length, 4)

  // Adversarial QA Depth Gate (v0.44 hardened: comment-only stubs MUST FAIL, real test+assert passes)
  const happyOnlyQa = checkQaContractDepth(
    [{ path: 'test/slice-01.test.mjs', content: 'test("health", async () => { const r = await fetch(url + "/api/health"); assert.equal(r.status, 200); });' }],
    { requireAdversarialDepth: true },
  )
  assert.equal(happyOnlyQa.ok, false, 'Happy-path-only QA contract MUST fail adversarial depth gate')

  const commentOnlyQa = checkQaContractDepth(
    [{
      path: 'test/slice-02-fake.test.mjs',
      content: `
        // 1. Fake order anti-hallucination -> 404 not_found
        // 2. Multi-turn unresolved_streak >= 2 -> escalated handoff state
        // 3. Stale expectedVersion -> 409 Conflict + action_token idempotency
        // 4. Frontend data-portal & renderRichCard cards payload
      `,
    }],
    { requireAdversarialDepth: true },
  )
  assert.equal(commentOnlyQa.ok, false, 'Comment-only QA stub MUST be rejected by hardened checkQaContractDepth')
  assert.equal(commentOnlyQa.matchedDimensions.length, 0)

  const adversarialQa = checkQaContractDepth(
    [{
      path: 'test/slice-02.test.mjs',
      content: `
        import test from 'node:test'
        import assert from 'node:assert/strict'
        test('anti-hallucination rejects fake order with 404', async () => {
          const fakeRes = await fetch(url + '/api/orders/FAKE-999')
          assert.equal(fakeRes.status, 404)
          assert.equal((await fakeRes.json()).code, 'not_found')
        })
        test('loop breaker escalates when unresolved_streak reaches 2', async () => {
          const turn = await fetch(url + '/api/chat', { method: 'POST', body: JSON.stringify({ unresolved_streak: 2 }) })
          assert.equal((await turn.json()).handoffState, 'escalated')
        })
        test('stale expectedVersion triggers 409 conflict and replays action_token idempotency', async () => {
          const conflict = await fetch(url + '/api/tickets/1/claim', { method: 'POST', body: JSON.stringify({ expectedVersion: 1, action_token: 'tok-1' }) })
          assert.equal(conflict.status, 409)
        })
        test('frontend renders data-portal and renderRichCard cards', async () => {
          const html = await fetch(url + '/').then(r => r.text())
          assert.match(html, /data-portal/)
          assert.ok(Array.isArray(payload.cards) && html.includes('renderRichCard'))
        })
      `,
    }],
    { requireAdversarialDepth: true },
  )
  assert.equal(adversarialQa.ok, true, adversarialQa.summary)
  assert.equal(adversarialQa.matchedDimensions.length, 4)
  assert.ok(plan.estimatedStepsBudget >= 100)
  assert.ok(plan.estimatedTokensBudget.low > 0 && plan.estimatedTokensBudget.high > plan.estimatedTokensBudget.low)

  // Lean standard-project guard (v0.45): moderate 2-node/3-feature flow without deep blueprint stays 1 slice unless opted in
  const moderateFlow: ArchFlowSpec = {
    nodes: [
      { id: 'L1-A', lane: 'L1', title: '客户订单中心', capabilities: ['C1'] },
      { id: 'L3-A', lane: 'L3', title: '订单查询服务', kind: 'primary' },
      { id: 'L3-B', lane: 'L3', title: '通知服务', kind: 'primary' },
    ],
    edges: [
      { from: 'L1-A', to: 'L3-A', kind: 'sync' },
      { from: 'L1-A', to: 'L3-B', kind: 'sync' },
    ],
  }
  const leanPlan = planVerticalStorySlices(
    moderateFlow,
    [{ code: 'C1', title: '订单列表', tier: 'v1_must', risk_level: 'L1' }],
    [
      { id: 'F-01', title: '订单列表', acceptance: '查看订单' },
      { id: 'F-02', title: '订单详情', acceptance: '查看详情' },
      { id: 'F-03', title: '消息提醒', acceptance: '发送提醒' },
    ],
    { repoId: 'app', isZeroDep: true },
  )
  assert.ok(leanPlan)
  assert.equal(leanPlan.storyComplexityReport[0].subSliceCount, 1, 'Standard moderate project must NOT silently sub-slice without opt-in or deep blueprint')
  const optedInPlan = planVerticalStorySlices(
    moderateFlow,
    [{ code: 'C1', title: '订单列表', tier: 'v1_must', risk_level: 'L1' }],
    [
      { id: 'F-01', title: '订单列表', acceptance: '查看订单' },
      { id: 'F-02', title: '订单详情', acceptance: '查看详情' },
      { id: 'F-03', title: '消息提醒', acceptance: '发送提醒' },
    ],
    { repoId: 'app', isZeroDep: true, deepSubSlicing: true },
  )
  assert.ok(optedInPlan)
  assert.ok(optedInPlan.storyComplexityReport[0].subSliceCount >= 2, 'Explicit deepSubSlicing: true activates modular sub-slicing')
})

test('v0.43 Reference Repo Teardown + Multi-Wave Evolution (Wave 1 Release -> Wave 2 Brownfield Test-Locking)', () => {
  const root = mkdtempSync(join(tmpdir(), 'bench-v43-'))
  try {
    // 0. Security boundary checks on analyzeReferenceRepoBlueprint
    assert.throws(
      () => analyzeReferenceRepoBlueprint('/etc'),
      /安全拦截：禁止扫描系统目录/,
      'Must block system directories such as /etc',
    )
    const emptyNonRepo = join(root, 'not-a-repo')
    mkdirSync(emptyNonRepo, { recursive: true })
    assert.throws(
      () => analyzeReferenceRepoBlueprint(emptyNonRepo),
      /安全拦截：目标目录缺少代码仓库标识/,
      'Must reject directories without code repository markers',
    )

    // 1. Build a multi-module benchmark reference repo with REAL executable code (not comment-only)
    const refDir = join(root, 'ref-enterprise-stack')
    mkdirSync(join(refDir, 'backend', 'domains'), { recursive: true })
    mkdirSync(join(refDir, 'web'), { recursive: true })
    writeFileSync(join(refDir, 'package.json'), JSON.stringify({ name: 'ref-enterprise-stack', version: '1.0.0' }))
    for (let i = 1; i <= 7; i++) {
      const filler = Array.from({ length: 300 }, (_, k) => `export function engineStep_${i}_${k}() { return ${k}; }`).join('\n')
      writeFileSync(
        join(refDir, 'backend', 'domains', `mod_${i}.ts`),
        [
          `export const searchSql_${i} = 'CREATE VIRTUAL TABLE docs_fts USING fts5(content); SELECT bm25(docs_fts) FROM docs_fts;'`,
          `export function guardState_${i}(unresolved_streak: number, expected_version: number, action_token: string) {`,
          `  if (unresolved_streak >= 2) return { loop_breaker: true, handoff: true };`,
          `  if (expected_version < 1) return { status: 409, error: 'conflict', action_token };`,
          `  return { daily_budget: 100, response_cache: true, status: 429, auth: 'rbac_jwt' };`,
          `}`,
          filler,
        ].join('\n') + '\n',
      )
    }
    writeFileSync(join(refDir, 'web', 'cards.js'), 'export function renderOrderCard() { return "rich_card confirm_card trace_strip internal_note"; }\n')

    const bp = analyzeReferenceRepoBlueprint(refDir, { repoLabel: 'RefEnterpriseStack' })
    assert.equal(bp.depthSignals.modularDomainEngines, true)
    assert.equal(bp.depthSignals.statefulGuardsAndLoopBreaker, true)
    assert.equal(bp.depthSignals.optimisticConcurrencyAndIdempotency, true)
    assert.equal(bp.depthSignals.nativeSearchAndScaleCorpus, true)
    assert.equal(bp.depthSignals.costAndQuotaShield, true)
    assert.equal(bp.depthSignals.generativeRichUiCards, true)
    assert.ok(bp.matchedPatternCodes.includes('P19'))
    assert.ok(bp.matchedPatternCodes.includes('P20'))
    assert.ok(bp.matchedPatternCodes.includes('P21'))
    assert.ok(bp.vaultDrafts.length >= 2)

    const fdeClonedPath = '/Users/wyx/.gemini/antigravity/brain/094291bb-e123-4d68-8dbd-5e15414e4eb7/scratch/FDE-Stack'
    if (existsSync(fdeClonedPath)) {
      const fdeBp = analyzeReferenceRepoBlueprint(fdeClonedPath, { repoLabel: 'FDE-Stack' })
      assert.equal(fdeBp.complexityTier, 'enterprise_deep')
      assert.ok(fdeBp.totals.totalLines > 20000)
      assert.equal(fdeBp.recommendedPlanningBudget.recommendedSubSlicesPerHeavyPortal, 3)
    }

    // 2. End-to-End Wave 1 (released) -> launchNextWave (Wave 2 locks Wave 1 test files via SHA-256 anchors)
    const appRepo = join(root, 'target-app')
    mkdirSync(join(appRepo, 'src'), { recursive: true })
    mkdirSync(join(appRepo, 'test'), { recursive: true })
    git(appRepo, 'init', '-b', 'main')
    writeFileSync(join(appRepo, 'src', 'server.mjs'), 'export const wave = 1;\n')
    writeFileSync(join(appRepo, 'test', 'slice-01-foundation.test.mjs'), 'import test from "node:test"; test("w1", () => {});\n')
    git(appRepo, 'add', '-A')
    git(appRepo, '-c', 'user.name=T', '-c', 'user.email=t@t', '-c', 'commit.gpgsign=false', 'commit', '-m', 'wave-1-release')
    const w1Commit = git(appRepo, 'rev-parse', 'HEAD')

    const store = new TeamStore(join(root, 'studio.sqlite'))
    try {
      store.companyCommand('companyModelConnection', 'c-v43', {
        id: 'conn-v43', name: 'TestConn', protocol: 'openai', baseUrl: 'http://127.0.0.1:9999/v1',
        credentialEnv: '', defaultModel: 'test-model', thinking: false, applyAllRoles: true,
      })
      store.companyCommand('companyEmployee', 'e-p', { id: 'emp-p', roleId: 'product', expected: 0, name: 'Maya', concurrency: 1 })
      store.companyCommand('companyEmployee', 'e-e', { id: 'emp-e', roleId: 'engineering', expected: 0, name: 'Ethan', concurrency: 2 })
      store.companyCommand('companyEmployee', 'e-q', { id: 'emp-q', roleId: 'qa', expected: 0, name: 'Claire', concurrency: 2 })
      const ov = store.companyOverview()
      const issued = store.issueProject('issue-v43', {
        projectId: 'proj-v43',
        name: '跨领域交易协同台',
        rootDirectory: appRepo,
        goal: '构建多波次演进的企业交易与智能协同系统',
        employees: ov.employees.map(e => ({
          id: String(e.id), revision: Number(e.revision), roleVersion: Number(ov.roles.find(r => r.id === e.role_id)?.version ?? 1),
        })),
        autoInitRepo: true,
        autoPipeline: false,
      })

      const bd0 = store.board('proj-v43')
      const prop = store.dispatch('proj-v43', 'spec', 'spec-v43', {
        issueId: issued.issueId,
        description: 'Wave 1 核心主干方案',
        rules: [{
          repoId: bd0.repos[0].repoId,
          baseline: w1Commit,
          paths: ['docs', 'test', 'src', 'public'],
          anchors: [],
          checks: [{ repoId: bd0.repos[0].repoId, id: 'verify', version: 1 }],
        }],
        scenarios: [],
        features: [
          { id: 'F-01', title: '交易主列表与检索', acceptance: '开箱展示真实交易记录' },
        ],
      }) as { id: string; digest: string }
      store.dispatch('proj-v43', 'decideSpec', 'dec-v43', { id: prop.id, digest: prop.digest, approve: true })
      store.dispatch('proj-v43', 'saveFeature', 'sf-v43', {
        issueId: issued.issueId,
        id: 'F-01',
        title: '交易主列表与检索',
        acceptance: '开箱展示真实交易记录',
        status: 'passing',
        evidence: 'Wave 1 已验收通过',
      })

      // Simulate Wave 1 already released on pipeline
      store.dispatch('proj-v43', 'analyzeReferenceRepo', 'bp-v43', { repoPath: refDir, repoLabel: 'RefEnterpriseStack' })
      const waves0 = store.dispatch('proj-v43', 'planProjectWaves', 'pw-v43', {}) as unknown as { waves: { waveNumber: number; status: string }[] }
      assert.equal(waves0.waves.length, 3)

      // Mark Wave 1 released via pipeline stage reconciliation
      ;(store as unknown as { db: { prepare: (sql: string) => { run: (...args: unknown[]) => void } } })
        .db.prepare(`INSERT INTO project_pipelines(project_id, issue_id, mode, stage, updated_at)
          VALUES (?, ?, 'auto', 'released', CURRENT_TIMESTAMP)
          ON CONFLICT(project_id, issue_id) DO UPDATE SET stage='released', updated_at=CURRENT_TIMESTAMP`)
        .run('proj-v43', issued.issueId)

      const bdReleased = store.board('proj-v43')
      assert.equal(bdReleased.waveRoadmap.waves[0].status, 'released')
      assert.equal(bdReleased.waveRoadmap.nextLaunchableWave, 2)
      assert.equal(bdReleased.referenceBlueprint?.repoName, 'RefEnterpriseStack')

      // Launch Wave 2!
      const w2 = store.dispatch('proj-v43', 'launchNextWave', 'launch-w2', {}) as unknown as {
        waveNumber: number
        lockedPriorTestFiles: string[]
        addedFeatures: string[]
        createdTasks: string[]
        scheduledRuns: string[]
      }
      assert.equal(w2.waveNumber, 2)
      assert.deepEqual(w2.lockedPriorTestFiles, ['test/slice-01-foundation.test.mjs'])
      assert.ok(w2.addedFeatures.includes('W2-F01'))
      assert.ok(w2.createdTasks.length >= 3)
      assert.equal(w2.scheduledRuns.length, 1)

      // Verify Wave 1 passing feature F-01 is preserved while W2-F01.. are added
      const featsAfter = store.listFeatures('proj-v43', issued.issueId)
      assert.equal(featsAfter.find(f => f.id === 'F-01')?.status, 'passing')
      assert.equal(featsAfter.find(f => f.id === 'W2-F01')?.status, 'failing')

      // Verify Wave 2 physically locks Wave 1's test file in Snapshot.rule.anchors AND enforces dependency order!
      const buildTaskId = w2.createdTasks.at(-1)!
      assert.throws(
        () => store.dispatch('proj-v43', 'run', 'sched-w2-build', { taskId: buildTaskId, manualCommit: w1Commit }),
        /依赖尚未验收/,
      )
      const runRow = store.run('proj-v43', w2.scheduledRuns[0])
      const snap = JSON.parse(runRow.snapshot) as Snapshot
      assert.equal(snap.waveNumber, 2)
      assert.equal(snap.deepContract, true)
      assert.ok(
        snap.rule.anchors.some(a => a.file === 'test/slice-01-foundation.test.mjs' && a.sha256.length === 64),
        'Wave 2 MUST SHA-256 lock Wave 1 test files as immutable readOnlyAnchors',
      )

      // 3. Project-derived Wave planning for a non-AI tool project must NOT inject AI customer-service boilerplate
      const toolRepo = join(root, 'csv-tool-app')
      mkdirSync(join(toolRepo, 'src'), { recursive: true })
      git(toolRepo, 'init', '-b', 'main')
      writeFileSync(join(toolRepo, 'src', 'index.mjs'), 'export const ok = true;\n')
      git(toolRepo, 'add', '-A')
      git(toolRepo, '-c', 'user.name=T', '-c', 'user.email=t@t', '-c', 'commit.gpgsign=false', 'commit', '-m', 'init')
      const issuedTool = store.issueProject('issue-tool', {
        projectId: 'proj-csv-tool',
        name: '财务对账与报表工具',
        rootDirectory: toolRepo,
        goal: '导入银行流水与发票完成自动勾稽对账',
        employees: ov.employees.map(e => ({
          id: String(e.id), revision: Number(e.revision), roleVersion: Number(ov.roles.find(r => r.id === e.role_id)?.version ?? 1),
        })),
        autoInitRepo: true,
        autoPipeline: false,
      })
      ;(store as unknown as { db: { prepare: (sql: string) => { run: (...args: unknown[]) => void } } })
        .db.prepare(`INSERT INTO project_capabilities(id, project_id, code, title, portal, dimension, risk_level, ui_mode, tier, description, source, updated_at)
          VALUES ('cap-csv-v2', 'proj-csv-tool', 'CAP-V2-01', '批量 CSV 导出与差异自动标红', 'workbench', 'core', 'L1', 'page', 'v2', '支持百万行差异明细按规则导出', 'manual', CURRENT_TIMESTAMP)`)
        .run()
      const toolWaves = store.dispatch('proj-csv-tool', 'planProjectWaves', 'pw-tool', {}) as unknown as {
        waves: { waveNumber: number; features: { title: string; acceptance: string }[] }[]
      }
      assert.equal(toolWaves.waves.length, 2, 'Simple tool project with only v2 scope produces 2 focused waves')
      const w2Titles = toolWaves.waves[1].features.map(f => f.title).join(' ')
      assert.match(w2Titles, /批量 CSV 导出与差异自动标红/)
      assert.doesNotMatch(w2Titles, /Loop-Breaker|连续未决/)
      assert.ok(issuedTool.issueId)

      // 4. recoverRoleTaskPool reconciles orphaned running pool items on startup
      store.insertPoolTask({
        id: 'stale-pool-1',
        projectId: 'proj-csv-tool',
        roleId: 'engineering',
        assigneeName: 'Ethan',
        priority: 2,
        lane: 'heavy_work',
        kind: 'work_run',
        title: '残留运行任务',
        state: 'running',
      })
      assert.equal(store.roleTaskPoolSummary('proj-csv-tool').runningCount, 1)
      store.recoverRoleTaskPool()
      const afterRecover = store.roleTaskPoolSummary('proj-csv-tool')
      assert.equal(afterRecover.runningCount, 0, 'recoverRoleTaskPool must clear orphaned running items on restart')
      assert.equal(afterRecover.items.find(i => i.id === 'stale-pool-1')?.state, 'failed')
    } finally {
      store.close()
    }
  } finally {
    rmSync(root, { recursive: true, force: true })
  }
})

test('v0.44 analyzeReferenceRepo posts to Bench Vault /api/patterns and surfaces vaultErrors on failure', async t => {
  const root = mkdtempSync(join(tmpdir(), 'bench-v44-vault-'))
  t.after(() => rmSync(root, { recursive: true, force: true }))

  const refDir = join(root, 'ref-stack')
  mkdirSync(join(refDir, 'backend', 'domains'), { recursive: true })
  writeFileSync(join(refDir, 'package.json'), JSON.stringify({ name: 'ref-stack', version: '1.0.0' }))
  writeFileSync(
    join(refDir, 'backend', 'domains', 'guard.ts'),
    'export function check(unresolved_streak: number, expected_version: number, action_token: string) { return { status: 409, loop_breaker: unresolved_streak >= 2, expected_version, action_token }; }\n',
  )

  const received: { url: string; method: string; body: Record<string, unknown> }[] = []
  let failVault = false
  const mockVault = createServer((req, res) => {
    let raw = ''
    req.on('data', chunk => { raw += chunk })
    req.on('end', () => {
      if (failVault) {
        res.writeHead(500, { 'Content-Type': 'application/json' })
        return res.end(JSON.stringify({ error: 'vault unavailable' }))
      }
      received.push({ url: req.url || '', method: req.method || '', body: JSON.parse(raw || '{}') })
      res.writeHead(201, { 'Content-Type': 'application/json' })
      res.end(JSON.stringify({ id: `pat-${received.length}` }))
    })
  })
  await new Promise<void>(resolve => mockVault.listen(0, '127.0.0.1', () => resolve()))
  t.after(() => mockVault.close())
  const vaultPort = (mockVault.address() as { port: number }).port
  const prevVaultUrl = process.env.BENCH_VAULT_URL
  process.env.BENCH_VAULT_URL = `http://127.0.0.1:${vaultPort}`
  t.after(() => {
    if (prevVaultUrl === undefined) delete process.env.BENCH_VAULT_URL
    else process.env.BENCH_VAULT_URL = prevVaultUrl
  })

  const app = await startApp(join(root, 'data'))
  t.after(() => app.close())
  const html = await fetch(app.url).then(r => r.text())
  const token = /content="([a-f0-9]{64})"/.exec(html)?.[1]
  assert.ok(token)

  const callAction = async (action: string, args: Record<string, unknown>, projectId = 'vault-proj', cmdId = Math.random().toString(36).slice(2)) => {
    const res = await fetch(app.url + '/api/action', {
      method: 'POST',
      headers: { 'x-harness-session': token, 'content-type': 'application/json', origin: app.url },
      body: JSON.stringify({ action, args, projectId, commandId: cmdId }),
    })
    assert.equal(res.status, 200)
    return res.json()
  }

  await callAction('project', { name: 'Vault 集成测试', rootDirectory: root, sourceDirectories: [root] })
  const okRes = await callAction('analyzeReferenceRepo', { repoPath: refDir, repoLabel: 'RefStack', ingestToVault: true })
  assert.ok(okRes.vaultIngestedCount >= 1, `Expected >=1 ingested card, got ${JSON.stringify(okRes)}`)
  assert.deepEqual(okRes.vaultErrors, [])
  assert.ok(received.every(r => r.url === '/api/patterns' && r.method === 'POST'), `Expected POST /api/patterns, got ${JSON.stringify(received)}`)

  failVault = true
  const errRes = await callAction('analyzeReferenceRepo', { repoPath: refDir, repoLabel: 'RefStack', ingestToVault: true })
  assert.equal(errRes.vaultIngestedCount, 0)
  assert.ok(Array.isArray(errRes.vaultErrors) && errRes.vaultErrors.length >= 1, `Expected vaultErrors to surface failure: ${JSON.stringify(errRes)}`)
})
