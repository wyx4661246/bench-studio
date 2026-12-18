import test from 'node:test'
import assert from 'node:assert/strict'
import { renderStructuredPrdMarkdown } from '../src/team-store.ts'
import type { Spec } from '../src/contracts.ts'

test('v0.24 renderStructuredPrdMarkdown renders Strategic DDD spine (Ubiquitous Language, Bounded Contexts, Context Map, Event Storming) and groups features by context', () => {
  const spec: Spec = {
    description: '基于战略 DDD 建模的企业级智能客服系统（V1 聚焦 Web Widget + 三栏坐席工作台）。',
    rules: [],
    scenarios: [],
    domainModel: {
      ubiquitousLanguage: [
        { term: '会话', english: 'Session', definition: '客户从进入咨询到问题解决的实时对话上下文', boundary: 'Session≠Ticket：会话是实时交互态，工单是异步流转任务' },
        { term: '交接包', english: 'HandoffBundle', definition: 'AI 转人工时冻结的摘要、意图、订单轨迹与风险标签快照', boundary: '只读快照，禁止人工接管后再被 AI 改写' },
      ],
      boundedContexts: [
        {
          id: 'BC-01',
          name: '对话与转人工上下文',
          subdomain: 'core',
          responsibility: '管理实时会话生命周期与 5 级不可打断转人工协议',
          aggregates: ['Session', 'HandoffBundle'],
          invariants: ['显式转人工指令 1 轮内必须进入排队，禁止挽留'],
          publishes: ['EscalationRequested', 'HandoffCompleted'],
        },
        {
          id: 'BC-02',
          name: '工单与 SLA 上下文',
          subdomain: 'supporting',
          responsibility: '承接跨时异步问题跟进与单部门 SLA 升级',
          aggregates: ['Ticket'],
          invariants: ['同 idempotency_key 绝不重复创建工单'],
          subscribes: ['EscalationRequested'],
        },
      ],
      contextMap: [
        { upstream: '对话与转人工上下文', downstream: '工单与 SLA 上下文', pattern: '领域事件', contract: 'EscalationRequested 携带 tenant_id 与 HandoffBundle 快照' },
      ],
      eventFlows: [
        {
          name: '低置信度自动转人工主链',
          actor: '终端客户',
          command: 'SendCustomerMessage',
          aggregate: 'Session（校验连续2轮置信<0.6）',
          event: 'EscalationRequested',
          policy: '冻结 HandoffBundle 并推入坐席 SLA 队列',
          context: '对话与转人工上下文',
        },
      ],
    },
    features: [
      { id: 'F-01', context: '对话与转人工上下文', module: '转人工协议', priority: 'P0', title: '显式转人工不可拦截', acceptance: '当客户输入「转人工」时，系统必须在 1 轮内发布 EscalationRequested 并入队。' },
      { id: 'F-02', context: '工单与 SLA 上下文', module: '工单闭环', priority: 'P0', title: '工单创建幂等', acceptance: '当同 idempotency_key 重复提交建单时，系统必须返回原工单 ID 且不新增记录。' },
    ],
  }

  const md = renderStructuredPrdMarkdown(spec, 2)
  assert.match(md, /## 4\. 按限界上下文归组的 EARS 原子验收条款/)
  assert.match(md, /## 5\. 战略 DDD 领域建模与状态边界/)
  assert.match(md, /统一语言术语表/)
  assert.match(md, /Session≠Ticket/)
  assert.match(md, /🔥 核心域 Core/)
  assert.match(md, /🧩 支撑域 Supporting/)
  assert.match(md, /上下文集成边界/)
  assert.match(md, /轻量事件风暴主链/)
  assert.match(md, /EscalationRequested/)
  assert.match(md, /### 对话与转人工上下文/)
  assert.match(md, /### 工单与 SLA 上下文/)
})
