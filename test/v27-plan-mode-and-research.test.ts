import test from 'node:test'
import assert from 'node:assert/strict'
import { mkdtempSync, mkdirSync, rmSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { createServer } from 'node:http'
import { TeamStore } from '../src/team-store.ts'
import { Supervisor } from '../src/runtime.ts'

test('v0.27 Stage 0 addBriefSource + AI runProductResearch auto-authorize sources and feed Gate 0 & Maya plan', async () => {
  const dir = mkdtempSync(join(tmpdir(), 'bench-v27-'))
  const repoDir = join(dir, 'repo')
  mkdirSync(repoDir, { recursive: true })

  let lastRequestBody = ''
  const mockLlm = createServer(async (req, res) => {
    const chunks: Buffer[] = []
    for await (const c of req) chunks.push(c as Buffer)
    lastRequestBody = Buffer.concat(chunks).toString('utf8')
    res.writeHead(200, { 'Content-Type': 'application/json' })
    res.end(JSON.stringify({
      model: 'mock-v27',
      choices: [{
        finish_reason: 'stop',
        message: {
          content: '```json\n' + JSON.stringify({
            summary: '企业 AI 客服赛道正从纯问答机器人转向“可信引用 + 坐席 Copilot + 显式转人工”混合架构，最大机会在冷启动向导与高危客诉硬门控。',
            competitors: [
              {
                name: 'Intercom Fin',
                positioning: '中大型 SaaS 客户支持',
                pricingModel: '$0.99 / AI 解决会话',
                strengths: '冷启动抓文档极快，引用准确度高',
                weaknesses: '国内私有化与企微生态支持弱，高峰成本高',
                opportunity: '主打多租户混合部署 + 企微/Web 闭环 + 单会话成本封顶',
              },
              {
                name: 'Zendesk AI',
                positioning: '企业级全渠道客服与工单',
                pricingModel: '按坐席订阅 + AI 插件包',
                strengths: '工单 SLA 与技能组路由成熟',
                weaknesses: '配置沉重、中小租户实施周期长',
                opportunity: 'V1 聚焦单部门三态工单与 30 分钟冷启动',
              },
            ],
            gaps: ['需要确认首批标杆租户的客单价区间', '需要确认是否对接存量 ERP 订单接口'],
            reportMarkdown: '# Stage 0 · 行业与竞品调研简报\n\n## 1. 行业现状\n企业 AI 客服进入可信可审计阶段。\n\n## 2. 竞品拆解\nIntercom Fin 与 Zendesk AI 是主要对标。\n',
          }) + '\n```',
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
      credentialEnv: '', defaultModel: 'mock-v27', thinking: false, applyAllRoles: true,
    })
    store.companyCommand('companyEmployee', 'emp-p', {
      id: 'emp-maya', roleId: 'product', expected: 0, name: 'Maya', concurrency: 1,
    })
    const ov = store.companyOverview()
    store.issueProject('iss-1', {
      projectId: 'proj-v27',
      name: '智能客服系统',
      rootDirectory: repoDir,
      employees: ov.employees.map(e => ({
        id: String(e.id), revision: Number(e.revision), roleVersion: Number(ov.roles.find(r => r.id === e.role_id)?.version ?? 1),
      })),
      goal: '做一个企业级智能客服系统',
      autoInitRepo: true,
      autoPipeline: false,
    })

    // 1. User manually adds a business brief in Stage 0 -> immediately status='model' & visible in board().sources
    const brief = store.dispatch('proj-v27', 'addBriefSource', 'brief-1', {
      category: 'business',
      label: '首批客户定价与预算口径',
      body: '首批面向 50 家成长型电商与 SaaS 企业，目标客单价 3.6 万/年，要求单会话大模型成本 ≤ ¥0.15。',
    }) as { id: string; status: string }
    assert.equal(brief.status, 'model')

    let bd = store.board('proj-v27')
    assert.equal(bd.sources.length, 1)
    assert.equal(bd.sources[0].label, '首批客户定价与预算口径')
    assert.equal(bd.sources[0].status, 'model')

    // 2. Trigger Stage 0 AI Market & Competitor Research
    const started = store.dispatch('proj-v27', 'runProductResearch', 'res-1', {
      focus: '重点拆解 Intercom Fin 定价与冷启动策略',
    }) as { id: string; state: string }
    assert.equal(started.state, 'queued')

    const sup = new Supervisor(store, dir)
    try {
      const deadline = Date.now() + 8000
      while (Date.now() < deadline) {
        const list = store.listProductResearchSessions('proj-v27')
        if (list[0]?.state === 'done' || list[0]?.state === 'failed') break
        await new Promise(r => setTimeout(r, 80))
      }
    } finally {
      await sup.close()
    }

    bd = store.board('proj-v27')
    assert.equal(bd.researchSessions.length, 1)
    assert.equal(bd.researchSessions[0].state, 'done')
    assert.equal(bd.researchSessions[0].competitors.length, 2)
    assert.equal(bd.researchSessions[0].gaps.length, 2)
    assert.ok(lastRequestBody.includes('首批客户定价与预算口径'), 'Research prompt should read existing Stage 0 brief')
    assert.ok(bd.artifacts.some(a => a.stage_id === '00-research'), '00-research artifact should be saved')
    assert.equal(bd.sources.length, 2, '00-research should also be auto-authorized into project sources')
    assert.ok(bd.messages.some(m => String(m.body).startsWith('__AGENT__:research:')))

    // 3. Verify Gate 0 Clarification automatically inherits Stage 0 sourcesBlock
    store.dispatch('proj-v27', 'startClarification', 'cl-1', {})
    const claimedCl = store.claimClarificationSession()
    assert.ok(claimedCl, 'Clarification session should be claimable')
    assert.ok(claimedCl.sourcesBlock.includes('首批客户定价与预算口径'), 'Gate 0 clarification should include manual brief')
    assert.ok(claimedCl.sourcesBlock.includes('行业与竞品调研简报'), 'Gate 0 clarification should include 00-research report')

    // 4. Verify Maya plan (#ask kind=plan) automatically attaches model-authorized sources when none explicitly passed
    const mayaMember = bd.members.find(m => m.name === 'Maya')
    assert.ok(mayaMember)
    const askRes = store.dispatch('proj-v27', 'ask', 'ask-plan-1', {
      kind: 'plan',
      memberId: mayaMember.id,
      issueId: bd.issues[0].id,
    }) as { id: string }
    const claimedPlan = store.claimAnalysis(askRes.id)
    assert.ok(claimedPlan)
    assert.ok(claimedPlan.prompt.includes('首批客户定价与预算口径'), 'Maya plan prompt should auto-attach Stage 0 brief')
    assert.ok(claimedPlan.prompt.includes('Intercom Fin'), 'Maya plan prompt should auto-attach 00-research.md')

    // 5. Verify deleteSource works cleanly
    const del = store.dispatch('proj-v27', 'deleteSource', 'del-1', { id: brief.id }) as unknown as { deleted: boolean }
    assert.equal(del.deleted, true)
    assert.equal(store.board('proj-v27').sources.length, 1)
  } finally {
    store.close()
    await new Promise<void>(resolve => mockLlm.close(() => resolve()))
    rmSync(dir, { recursive: true, force: true })
  }
})
