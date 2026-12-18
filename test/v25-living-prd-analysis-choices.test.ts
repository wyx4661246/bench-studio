import test from 'node:test'
import assert from 'node:assert/strict'
import { mkdtempSync, mkdirSync, rmSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { TeamStore, renderStructuredPrdMarkdown } from '../src/team-store.ts'
import type { Spec } from '../src/contracts.ts'

test('v0.25 renderStructuredPrdMarkdown renders Business Background, Analysis Process, and AGI Evolution Contract', () => {
  const spec: Spec = {
    description: '企业级智能客服系统（6 层活体 PRD）。',
    rules: [],
    scenarios: [],
    businessContext: {
      background: '企业现有客服依赖纯人工，大促期间排队超时严重，知识分散在飞书/PDF 中。',
      problemStatement: 'AI 易幻觉编造承诺，转人工需用户复述。',
      targetUsers: 'B 端企业客服团队与终端消费者',
      commercialModel: '按坐席订阅为锚 + AI 解决量阶梯增值；单会话 LLM 成本 ≤ ¥0.15',
      appetite: 'V1 聚焦 2–3 周最小闭环（Web Widget + 三栏坐席台 + 冷启动向导）',
      assumptions: ['首月为冷启动观察基线期'],
      successMetrics: [
        { metric: 'AI 直接解决率（冷启动后）', target: '>= 60%', type: 'primary' },
        { metric: '客户满意度 CSAT', target: '>= 4.5 / 5.0', type: 'guardrail' },
      ],
    },
    analysisProcess: [
      {
        step: '1. 预计使用量与规模档位推演',
        inputFacts: '目标客户为成长期 SaaS 企业，峰值咨询波动大，但首版需严控研发周期与成本',
        reasoning: 'MVP 单机最省钱但 50 租户并发易锁表；Enterprise 集群过重；Growth 档位平衡 SLA 与研发效率，交由负责人按实际量级最终拍板',
        conclusion: '提供 MVP / Growth / Enterprise 三档预计使用量供负责人选择，并自动联动架构定标',
        decisionRef: 'Q-SCALE',
      },
    ],
    evolutionContract: {
      northStarFormula: 'AI 解决率↑ 且 CSAT≥4.5 且 单会话 LLM 成本≤¥0.15',
      antiPatternLedger: ['禁止为拉高 AI 拦截率而隐藏或挽留用户显式转人工'],
      triggers: [
        {
          context: '知识库与可信问答',
          signal: '低置信拒答率周环比突增',
          threshold: '> 35% 持续 3 天',
          autonomy: 'L1_auto',
          action: '聚类高频未命中问题生成知识补充草稿并自动跑金标回归',
        },
        {
          context: '转人工与坐席工作台',
          signal: '商业定价或核心不变量变更',
          threshold: '任意触碰核心域不变量',
          autonomy: 'L3_gate',
          action: '阻断自动合并，产出增量 PRD Delta 交负责人门禁拍板',
        },
      ],
    },
  }

  const md = renderStructuredPrdMarkdown(spec, 2)
  assert.match(md, /## 1\. 业务背景、商业押注与目标指标/)
  assert.match(md, /业务背景与现状/)
  assert.match(md, /商业定价与单位经济/)
  assert.match(md, /本周期投入胃口/)
  assert.match(md, /### 2\.1 产品分析与推演过程/)
  assert.match(md, /关联交互选择 `Q-SCALE`/)
  assert.match(md, /### 6\.2 AGI 自动演化契约/)
  assert.match(md, /🟢 L1 全自动灰度/)
  assert.match(md, /🔴 L3 人工门禁拍板/)
  assert.match(md, /反模式墓地/)
})

test('v0.25 savePrdChoices persists user usage-scale pick, re-renders 01-prd, and syncs Gate 2 Architecture Profile', () => {
  const dir = mkdtempSync(join(tmpdir(), 'bench-v25-'))
  const repoDir = join(dir, 'repo')
  mkdirSync(repoDir, { recursive: true })
  const store = new TeamStore(join(dir, 'bench.sqlite'))
  try {
    store.companyCommand('companyEmployee', 'emp-p', {
      id: 'emp-maya', roleId: 'product', expected: 0, name: 'Maya', concurrency: 1,
    })
    const ov = store.companyOverview()
    const issued = store.issueProject('iss-1', {
      projectId: 'proj-v25',
      name: '智能客服系统',
      rootDirectory: repoDir,
      employees: ov.employees.map(e => ({
        id: String(e.id),
        revision: Number(e.revision),
        roleVersion: Number(ov.roles.find(r => r.id === e.role_id)?.version ?? 1),
      })),
      goal: '智能客服系统',
      autoInitRepo: true,
    }) as { issueId: string }

    const bd0 = store.board('proj-v25')
    const cmd = bd0.commands[0]
    const prop = store.dispatch('proj-v25', 'spec', 'spec-1', {
      issueId: issued.issueId,
      description: '智能客服 PRD',
      rules: [{ repoId: bd0.repos[0].repoId, paths: ['src'], anchors: [], checks: [{ id: cmd.id, version: cmd.version }] }],
      scenarios: [],
      clarifications: [
        {
          id: 'Q-SCALE',
          kind: 'scale',
          question: '预计未来 6–12 个月的使用量与规模档位？',
          options: [
            { value: 'mvp', label: 'MVP 轻量验证（≤50 QPS · 1-5 租户）', impact: '单机最快上线' },
            { value: 'growth', label: '成长商用 SaaS（50–1,000 QPS · 50 租户）', impact: '缓存+异步解耦' },
            { value: 'enterprise', label: '高并发企业级（1,000+ QPS · 多活分片）', impact: '独立集群多活' },
          ],
          recommended: 'growth',
        },
        {
          id: 'Q-DEPLOY',
          kind: 'deploy',
          question: '目标部署形态？',
          options: [
            { value: 'saas', label: 'SaaS 多租户云服务' },
            { value: 'self_hosted', label: '私有化独立部署' },
          ],
          recommended: 'saas',
        },
      ],
    }) as { id: string }

    const saved = store.dispatch('proj-v25', 'savePrdChoices', 'save-1', {
      proposalId: prop.id,
      answers: { 'Q-SCALE': 'enterprise', 'Q-DEPLOY': 'self_hosted' },
    }) as { syncedScale: string; syncedDeploy: string; answeredCount: number }

    assert.equal(saved.syncedScale, 'enterprise')
    assert.equal(saved.syncedDeploy, 'self_hosted')
    assert.equal(saved.answeredCount, 2)

    const bd = store.board('proj-v25')
    assert.equal(bd.architectureProfile.scaleTier, 'enterprise')
    assert.equal(bd.architectureProfile.deployMode, 'self_hosted')
    const prdArt = bd.artifacts.find(a => a.stage_id === '01-prd')
    assert.ok(prdArt?.content.includes('已拍板：enterprise'))
  } finally {
    store.close()
    rmSync(dir, { recursive: true, force: true })
  }
})
