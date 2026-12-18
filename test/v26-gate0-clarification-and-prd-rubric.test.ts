import test from 'node:test'
import assert from 'node:assert/strict'
import { mkdtempSync, mkdirSync, rmSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { createServer } from 'node:http'
import { TeamStore } from '../src/team-store.ts'
import { Supervisor } from '../src/runtime.ts'
import { buildPrdTraceabilityMatrix, computePrdQualityScore } from '../src/prd-quality.ts'
import type { Spec } from '../src/contracts.ts'

test('v0.26 computePrdQualityScore & buildPrdTraceabilityMatrix score 6-layer Living PRD and flag orphans', () => {
  const richSpec: Spec = {
    description: '完整 6 层活体智能客服 PRD',
    rules: [],
    scenarios: [],
    businessContext: {
      background: '大促客服排队积压、AI 瞎答退款政策导致客诉激增。',
      problemStatement: 'AI 幻觉与转人工重复陈述',
      commercialModel: '按坐席订阅 + AI 解决量增值，单会话成本 ≤ ¥0.15',
      appetite: 'V1 2–3 周最小可商用闭环',
      assumptions: ['[已确认] 首月为知识冷启动观察期'],
      successMetrics: [
        { metric: 'AI 解决率', target: '>=60%', type: 'primary' },
        { metric: 'CSAT', target: '>=4.5', type: 'guardrail' },
      ],
    },
    analysisProcess: [
      { step: '1. 业务现状', inputFacts: 'Vault 拆解', reasoning: '冷启动优先', conclusion: '前置导入向导' },
      { step: '2. 规模推演', inputFacts: '50租户', reasoning: 'Growth 平衡', conclusion: 'Growth 档位', decisionRef: 'Q-SCALE' },
      { step: '3. 边界拆分', inputFacts: '防串库', reasoning: 'DDD 拆分', conclusion: '3 个核心上下文' },
    ],
    domainModel: {
      ubiquitousLanguage: [
        { term: '会话', english: 'Session', definition: '实时对话' },
        { term: '工单', english: 'Ticket', definition: '异步任务' },
        { term: '交接包', english: 'HandoffBundle', definition: '只读摘要快照' },
        { term: '知识切片', english: 'Chunk', definition: '带权限标签片段' },
      ],
      boundedContexts: [
        { id: 'BC-01', name: '全渠道会话', subdomain: 'core', responsibility: '会话与转人工', aggregates: ['Session'], invariants: ['显式转人工不可拦截'], publishes: ['EscalationRequested'] },
        { id: 'BC-02', name: '可信问答', subdomain: 'core', responsibility: 'RAG 检索与拒答', aggregates: ['AnswerDraft'], invariants: ['低置信必须拒答'] },
        { id: 'BC-03', name: '工单服务', subdomain: 'supporting', responsibility: '工单与 SLA', aggregates: ['Ticket'], invariants: ['幂等建单'] },
      ],
      contextMap: [
        { upstream: '全渠道会话', downstream: '可信问答', pattern: '同步API', contract: 'AskWithTenant' },
        { upstream: '全渠道会话', downstream: '工单服务', pattern: '领域事件', contract: 'EscalationRequested' },
      ],
      eventFlows: [
        { name: '问答链', actor: '客户', command: 'SendMsg', aggregate: 'Session', event: 'MsgReceived', policy: '调用 RAG', context: '全渠道会话' },
        { name: '拒答链', actor: '系统', command: 'EvalConf', aggregate: 'AnswerDraft', event: 'LowConfidence', policy: '触发转人工', context: '可信问答' },
        { name: '建单链', actor: '坐席', command: 'CreateTicket', aggregate: 'Ticket', event: 'TicketCreated', policy: '启动 SLA', context: '工单服务' },
      ],
    },
    stateMachines: [{ entity: 'Session', states: ['AI', 'QUEUED', 'HUMAN'], transitions: ['AI->QUEUED'], illegalRules: ['CLOSED->AI 返回 409'] }],
    edgeCases: [
      { scenario: '冷启动空库', handling: '走 FAQ 兜底' },
      { scenario: '跨租户越权', handling: '返回 403' },
      { scenario: '并发重复建单', handling: '幂等返回原单' },
      { scenario: '模型超时', handling: '降级转人工' },
    ],
    clarifications: [
      { id: 'Q-SCALE', kind: 'scale', question: '预计使用量？', options: [{ value: 'growth', label: 'Growth' }], recommended: 'growth', answer: 'growth' },
      { id: 'Q-DEPLOY', kind: 'deploy', question: '部署形态？', options: [{ value: 'hybrid', label: 'Hybrid' }], recommended: 'hybrid', answer: 'hybrid' },
    ],
    features: [
      { id: 'F-01', context: '全渠道会话', title: '显式转人工', acceptance: '当用户输入转人工时，系统必须在 1 轮内入队且响应 < 800ms。' },
      { id: 'F-02', context: '全渠道会话', title: '跨租户拦截', acceptance: '当租户 B 访问租户 A 会话时，系统必须返回 403。' },
      { id: 'F-03', context: '可信问答', title: '低置信拒答', acceptance: '当置信度 < 0.60 时，系统必须 100% 触发拒答。' },
      { id: 'F-04', context: '可信问答', title: '原文引用', acceptance: '当 AI 回复命中知识库时，系统必须附带至少 1 条原文引用。' },
      { id: 'F-05', context: '工单服务', title: '幂等建单', acceptance: '当同幂等键重放时，系统必须返回 200 原单号且不新增记录。' },
      { id: 'F-06', context: '工单服务', title: 'SLA 告警', acceptance: '当工单超 24h 未闭环时，系统必须升级通知主管。' },
    ],
    milestones: [
      { id: 'M1', title: '架构设计', stageKind: 'design', goal: '出 02-design', featureIds: ['F-01', 'F-02'] },
      { id: 'M2', title: '锁定 QA 契约', stageKind: 'qa_contract', goal: '锁测试', featureIds: ['F-01', 'F-02', 'F-03', 'F-04', 'F-05', 'F-06'] },
      { id: 'M3', title: '核心实现', stageKind: 'build', goal: '实现全部功能', featureIds: ['F-01', 'F-02', 'F-03', 'F-04', 'F-05', 'F-06'] },
    ],
    evolutionContract: {
      northStarFormula: '解决率>=60% 且 CSAT>=4.5 且 成本<=0.15',
      antiPatternLedger: ['禁止隐藏转人工入口', '禁止无引用编造政策'],
      triggers: [
        { context: '可信问答', signal: '拒答率上升', threshold: '>35%', autonomy: 'L1_auto', action: '自动聚类补充知识草稿' },
        { context: '全渠道会话', signal: '核心不变量变更', threshold: '任意修改', autonomy: 'L3_gate', action: '人工门禁拍板' },
      ],
    },
  }

  const report = computePrdQualityScore(richSpec, { confirmedFactsCount: 5 })
  assert.equal(report.totalScore, 100)
  assert.equal(report.grade, 'A')
  assert.equal(report.topGaps.length, 0)

  const trace = buildPrdTraceabilityMatrix(richSpec)
  assert.equal(trace.rows.length, 3)
  assert.equal(trace.orphanFeatures.length, 0)
  assert.equal(trace.coveragePercent, 100)

  // Bare spec with orphan feature should be flagged
  const bareTrace = buildPrdTraceabilityMatrix({
    ...richSpec,
    features: [...(richSpec.features ?? []), { id: 'F-99', title: '孤岛功能', acceptance: '某功能' }],
  })
  assert.equal(bareTrace.orphanFeatures.length, 1)
  assert.equal(bareTrace.orphanFeatures[0].id, 'F-99')
})

test('v0.26 Gate 0 preClarify loop generates 6 multi-dim questions -> user submits -> syncs scale & injects confirmedClarifications into Maya plan', async () => {
  const dir = mkdtempSync(join(tmpdir(), 'bench-v26-'))
  const repoDir = join(dir, 'repo')
  mkdirSync(repoDir, { recursive: true })

  const mockLlm = createServer(async (req, res) => {
    const chunks: Buffer[] = []
    for await (const c of req) chunks.push(c as Buffer)
    res.writeHead(200, { 'Content-Type': 'application/json' })
    res.end(JSON.stringify({
      model: 'mock-v26',
      choices: [{
        finish_reason: 'stop',
        message: {
          content: JSON.stringify({
            analysisSummary: '当前仅有一句话目标，商业模式、预计使用量、部署形态与存量对接存在 4 处高杠杆分叉，先对齐再写 PRD。',
            questions: [
              {
                id: 'Q-BIZ', dimension: '商业模式', kind: 'business', question: '核心变现模式？', rationale: '决定计费与租户配额模块',
                options: [{ value: 'seat', label: '按坐席订阅', impact: '标准 SaaS' }, { value: 'usage', label: '按解决量计费', impact: '需精准计量账本' }],
                recommended: 'seat',
              },
              {
                id: 'Q-SCALE', dimension: '预计使用量', kind: 'scale', question: '预计未来 12 个月并发量级？', rationale: '直接决定架构定标与中间件取舍',
                options: [{ value: 'mvp', label: 'MVP ≤50 QPS' }, { value: 'growth', label: 'Growth 50-1000 QPS' }, { value: 'enterprise', label: 'Enterprise 1000+ QPS' }],
                recommended: 'growth',
              },
              {
                id: 'Q-DEPLOY', dimension: '部署形态', kind: 'deploy', question: '目标交付部署方式？', rationale: '决定租户隔离与离线模型包',
                options: [{ value: 'saas', label: '纯 SaaS' }, { value: 'hybrid', label: 'SaaS / 私有化双形态' }],
                recommended: 'hybrid',
              },
            ],
          }),
        },
      }],
    }))
  })
  await new Promise<void>(resolve => mockLlm.listen(0, '127.0.0.1', () => resolve()))
  const port = (mockLlm.address() as { port: number }).port

  const store = new TeamStore(join(dir, 'bench.sqlite'))
  try {
    store.companyCommand('companyModelConnection', 'conn-1', {
      id: 'mock-conn', name: 'Mock', protocol: 'openai', baseUrl: `http://127.0.0.1:${port}/v1`,
      credentialEnv: '', defaultModel: 'mock-v26', thinking: false, applyAllRoles: true,
    })
    store.companyCommand('companyEmployee', 'emp-p', {
      id: 'emp-maya', roleId: 'product', expected: 0, name: 'Maya', concurrency: 1,
    })
    const ov = store.companyOverview()
    store.issueProject('iss-1', {
      projectId: 'proj-v26',
      name: '企业客服系统',
      rootDirectory: repoDir,
      employees: ov.employees.map(e => ({
        id: String(e.id), revision: Number(e.revision), roleVersion: Number(ov.roles.find(r => r.id === e.role_id)?.version ?? 1),
      })),
      goal: '做一个企业智能客服系统',
      autoInitRepo: true,
      autoPipeline: true,
      preClarify: true,
    })

    const sup = new Supervisor(store, dir)
    try {
      const deadline = Date.now() + 8000
      while (Date.now() < deadline) {
        const list = store.listClarificationSessions('proj-v26')
        if (list[0]?.state === 'awaiting_user' || list[0]?.state === 'failed') break
        await new Promise(r => setTimeout(r, 80))
      }
    } finally {
      await sup.close()
    }

    const clList = store.listClarificationSessions('proj-v26')
    assert.equal(clList[0]?.state, 'awaiting_user')
    assert.equal(clList[0]?.questions.length, 3)

    const submitted = store.dispatch('proj-v26', 'submitClarification', 'sub-1', {
      id: clList[0].id,
      answers: { 'Q-BIZ': 'usage', 'Q-SCALE': 'enterprise', 'Q-DEPLOY': 'hybrid' },
      customNotes: '必须打通现有订单 ERP 接口',
      startPlan: true,
    }) as unknown as { state: string; syncedScale: string; syncedDeploy: string; confirmedFacts: string[]; nextRun: { id: string } }

    assert.equal(submitted.state, 'confirmed')
    assert.equal(submitted.syncedScale, 'enterprise')
    assert.equal(submitted.syncedDeploy, 'hybrid')
    assert.equal(submitted.confirmedFacts.length, 4)
    assert.ok(submitted.nextRun?.id, 'Submitting Gate 0 clarification should automatically enqueue Maya plan run')

    const bd = store.board('proj-v26')
    assert.equal(bd.architectureProfile.scaleTier, 'enterprise')
    assert.equal(bd.architectureProfile.deployMode, 'hybrid')
    assert.ok(bd.messages.some(m => String(m.body).startsWith('__AGENT__:clarify_done:')))
  } finally {
    store.close()
    await new Promise<void>(resolve => mockLlm.close(() => resolve()))
    rmSync(dir, { recursive: true, force: true })
  }
})
