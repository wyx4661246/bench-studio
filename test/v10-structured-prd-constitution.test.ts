import { test } from 'node:test'
import assert from 'node:assert/strict'
import { analysisPacket, reviewAnalysis } from '../src/analysis-loop.ts'
import { resolveConstitution } from '../src/presets.ts'
import { renderStructuredPrdMarkdown } from '../src/team-store.ts'
import type { Spec } from '../src/contracts.ts'

test('v0.10 Constitution milestone-order gate rejects qa_contract placed after build and accepts design -> qa_contract -> build', () => {
  const constitution = resolveConstitution('zero-dep-node22')
  const prompt = analysisPacket('plan', '产品经理', {
    repos: [{ id: 'app', baseline: 'abc123' }],
    commands: [{ repo_id: 'app', id: 'verify', version: 1, args: '[]' }],
    scenarioIds: [],
    constitution,
  })

  const badOrderPlan = {
    description: '把 qa_contract 误放在最后的方案',
    rules: [{ repoId: 'app', paths: ['src', 'docs'], anchors: [], checks: [{ id: 'verify', version: 1 }] }],
    scenarios: [],
    milestones: [
      { id: 'M1', title: '设计', stageKind: 'design', goal: '写设计文档' },
      { id: 'M2', title: '实现', stageKind: 'build', goal: '写代码' },
      { id: 'M3', title: '补测试', stageKind: 'qa_contract', goal: '最后才写测试' },
    ],
  }
  const badVerdict = reviewAnalysis('plan', prompt, JSON.stringify(badOrderPlan))
  assert.equal(badVerdict.action, 'correct')
  assert.match(badVerdict.detail, /qa_contract.*前置在 build 里程碑之前/)

  const goodOrderPlan = {
    ...badOrderPlan,
    milestones: [
      { id: 'M1', title: '设计', stageKind: 'design', goal: '写设计文档' },
      { id: 'M2', title: '测试契约锁', stageKind: 'qa_contract', goal: '先写并锁定测试' },
      { id: 'M3', title: '实现', stageKind: 'build', goal: '写代码跑通锁定测试' },
    ],
  }
  const goodVerdict = reviewAnalysis('plan', prompt, JSON.stringify(goodOrderPlan))
  assert.equal(goodVerdict.action, 'accept')
})

test('v0.10 renderStructuredPrdMarkdown outputs Kevin Yien + Linear + EARS sections and automatic v1 -> v2 Delta', () => {
  const v1: Spec = {
    description: '初版方案',
    rules: [{ repoId: 'app', baseline: 'a', paths: ['src'], anchors: [], checks: [{ repoId: 'app', id: 'verify', version: 1 }] }],
    scenarios: [],
    features: [
      { id: 'F-01', title: '登录', acceptance: '支持登录' },
    ],
    milestones: [
      { id: 'M1', title: '设计', stageKind: 'design', goal: '设计' },
      { id: 'M2', title: '编码', stageKind: 'build', goal: '编码' },
      { id: 'M3', title: '补测', stageKind: 'qa_contract', goal: '补测' },
    ],
  }
  const v2: Spec = {
    description: '基于 Node 22 零依赖架构的大麦演出票务选座与抢票系统。',
    rules: v1.rules,
    scenarios: [],
    scope: {
      inScope: ['观众端选座抢票闭环', '管理员演出与座位管理'],
      outOfScope: ['3D 全景选座（首版仅标准分区网格）', '真实第三方支付通道（首版使用可注故障 Stub）'],
    },
    roles: [
      { role: '观众', pages: ['演出列表', '选座页', '我的票夹'], permissions: ['浏览', '选座下单', '一键退票'], forbidden: ['访问 /api/admin/* 返回 403'] },
      { role: '管理员', pages: ['演出运营后台', '审计日志'], permissions: ['发布演出', '配置座位图'], forbidden: ['代客下单'] },
    ],
    journeys: [
      { name: '观众抢票主链路', actor: '观众', steps: ['登录观众账号', '进入选座页锁座', '模拟支付出票'] },
    ],
    stateMachines: [
      { entity: '座位 Seat', states: ['available', 'locked', 'sold'], transitions: ['available -> locked (观众下单)'], illegalRules: ['sold -> locked 直接拒绝并返回 409'] },
    ],
    edgeCases: [
      { scenario: '50 并发抢同一座位', handling: '单库事务原子条件更新，仅 1 请求成功，其余 49 个返回 409 SEAT_UNAVAILABLE' },
    ],
    decisionLog: [
      { topic: '并发锁策略', decision: 'SQLite 事务原子条件更新', rejected: 'Redis 分布式锁', rationale: '单机零依赖百级并发足够且易验收' },
    ],
    features: [
      { id: 'F-01', module: '身份与权限', priority: 'P0', title: '登录与安全审计', acceptance: '当用户提交密码时，系统必须使用 scrypt 加盐校验；越权访问返回 403 并写入 audit_logs。' },
      { id: 'F-02', module: '并发与可靠性护栏', priority: 'P0', title: '抢票防双卖', acceptance: '当 50 个并发请求抢购 10 个座位时，系统必须仅放行 10 单且无超卖。' },
    ],
    milestones: [
      { id: 'M1', title: '架构设计', stageKind: 'design', goal: '输出 docs/02-design.md' },
      { id: 'M2', title: '测试契约锁', stageKind: 'qa_contract', goal: '先写并锁定测试' },
      { id: 'M3', title: '核心实现', stageKind: 'build', goal: '实现主链路' },
    ],
    runtimeChecks: ['persistence_restart', 'auth_boundary', 'concurrency_stress', 'browser_cdp'],
    revisionDelta: ['吸收林清 8 条评审意见：补充审计日志、一键自动退票规则，并将 qa_contract 前置至 M2'],
  }

  const md = renderStructuredPrdMarkdown(v2, 2, { prevSpec: v1, constitutionTitle: '零依赖全栈工程宪法（推荐默认）' })
  assert.match(md, /## 0\. 相对 v1 的修订变更（Delta）/)
  assert.match(md, /新增功能条款 1 项：F-02 抢票防双卖/)
  assert.match(md, /里程碑排布调整：.*M2\[qa_contract\]/)
  assert.match(md, /### 2\.2 范围边界（In Scope vs Non-Goals）/)
  assert.match(md, /## 3\. 核心业务流程与交互设计（产品主线）/)
  assert.match(md, /### 3\.1 角色、入口与页面跳转流转图/)
  assert.match(md, /### 3\.2 端到端核心业务与交互流程图（全量旅程）/)
  assert.match(md, /```prd-flow/)
  assert.match(md, /## 4\. 按模块分组的 EARS 原子验收条款/)
  assert.match(md, /### 5\.5 领域状态机流转图与异常边界（State Machines & Edge Cases）/)
  assert.match(md, /```prd-state/)
  assert.match(md, /### 身份与权限/)
  assert.match(md, /### 2\.4 关键取舍决策日志（Decision Log）/)
})
