import { test } from 'node:test'
import assert from 'node:assert/strict'
import { createServer } from 'node:http'
import { mkdtempSync, rmSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { composeSpecialistsForGoal, formatScaleProfilePrompt } from '../src/specialists.ts'
import { TeamStore } from '../src/team-store.ts'
import { Supervisor } from '../src/runtime.ts'

test('v0.22 Dynamic Specialist Composer accurately maps Didi, Momo, JD, Feishu, and AI Support onto P1-P10 primitives', () => {
  const didi = composeSpecialistsForGoal('类滴滴网约车：实时 LBS 轨迹定位、双边派单调度、动态调价与行中安全风控', 'enterprise')
  assert.ok(didi.some(s => s.code === 'P5'), 'Didi needs P5 LBS & Dispatch')
  assert.ok(didi.some(s => s.code === 'P10'), 'Didi needs P10 Risk/Safety')

  const momo = composeSpecialistsForGoal('类陌陌社交：附近的人 LBS、语音连麦 RTC 直播间、虚拟币打赏分成与 UGC 内容安全', 'growth')
  assert.ok(momo.some(s => s.code === 'P6'), 'Momo needs P6 IM/RTC')
  assert.ok(momo.some(s => s.code === 'P3'), 'Momo needs P3 Payment/Virtual Coin Ledger')

  const jd = composeSpecialistsForGoal('类京东电商：多仓拆单履约、国补核销与退款回滚、黑号风控与 SKU 主数据', 'enterprise')
  assert.ok(jd.some(s => s.code === 'P2'), 'JD needs P2 Order & Fulfillment')
  assert.ok(jd.some(s => s.code === 'P3'), 'JD needs P3 Payment & Subsidy Ledger')

  const feishu = composeSpecialistsForGoal('类飞书企业协同：多租户组织架构、CRDT 多人实时协同文档与动态会签审批流', 'growth')
  assert.ok(feishu.some(s => s.code === 'P8'), 'Feishu needs P8 CRDT & BPM')
  assert.ok(feishu.some(s => s.code === 'P1'), 'Feishu needs P1 Master Data & Multi-tenant')
})

test('v0.22 setArchitectureProfile & 2-beat runRedTeamReview execute 5-dim specialist attack -> Ethan Scale-Aware ADR & 02-adr artifact', async () => {
  const dir = mkdtempSync(join(tmpdir(), 'harness-v22-redteam-'))
  let step = 0
  const srv = createServer((req, res) => {
    const chunks: Buffer[] = []
    req.on('data', c => chunks.push(c))
    req.on('end', () => {
      step++
      const content = step === 1
        ? JSON.stringify({
            summary: '当前成长商用架构在同步主路径延迟预算与非全额退款回滚上存在 2 处高危硬伤。',
            findings: [
              {
                specialist: 'AI / RAG 与评测治理专家',
                dimension: '延迟预算',
                severity: 'high',
                title: '同步路径缺少语义缓存与重排超时熔断',
                detail: '未设置 300ms 精排超时降级，高峰期 TTFT 将击穿 800ms 红线。',
              },
              {
                specialist: '风控安全、合规与 SRE 容灾专家',
                dimension: '风控安全',
                severity: 'high',
                title: 'RAG 向量检索未在 DAO 层硬注入 tenant_id',
                detail: '存在跨租户知识库串数风险，必须在检索入口强制校验租户过滤。',
              },
            ],
          })
        : '收到红队质询，按 **成长商用 SaaS** 规模逐条定调：\n\n| ADR 编号 | 核心决策 | 当前规模落地方案 | 放弃方案与理由 | 升档触发阈值 |\n|---|---|---|---|---|\n| ADR-01 | 检索精排降级 | Cross-Encoder 设 300ms 超时熔断降级 BM25 | 放弃自建 GPU 集群（当前 QPS 过重） | QPS > 1000 |\n| ADR-02 | 多租户检索隔离 | DAO 统一硬注入 tenant_id | 放弃每租户独立物理库 | 大客户私有化要求 |'
      res.writeHead(200, { 'Content-Type': 'application/json' })
      res.end(JSON.stringify({
        id: `chatcmpl-v22-${step}`,
        model: 'mock-v22',
        choices: [{ index: 0, finish_reason: 'stop', message: { role: 'assistant', content } }],
        usage: { total_tokens: 180 },
      }))
    })
  })
  await new Promise<void>(done => srv.listen(0, '127.0.0.1', () => done()))
  const port = (srv.address() as { port: number }).port
  const prevKey = process.env.V22_MOCK_KEY
  process.env.V22_MOCK_KEY = 'mock-key-v22'
  try {
    const store = new TeamStore(join(dir, 'workspace.sqlite'))
    store.companyCommand('companyModelConnection', 'conn', {
      id: 'conn-v22', name: 'Mock', protocol: 'openai',
      baseUrl: `http://127.0.0.1:${port}/v1`, credentialEnv: 'V22_MOCK_KEY',
      defaultModel: 'mock-v22', applyAllRoles: true,
    })
    store.companyCommand('companyEmployee', 'emp-e', { id: 'emp-ethan', name: 'Ethan', roleId: 'engineering', concurrency: 2, expected: 0 })
    const overview = store.companyOverview()
    const engRole = overview.roles.find(r => r.id === 'engineering')!
    store.issueProject('issue-v22', {
      projectId: 'proj-v22',
      name: 'AI 客服商业版',
      rootDirectory: dir,
      goal: '打造多租户商业级 AI 智能客服与知识库 RAG 工作台',
      employees: [{ id: 'emp-ethan', revision: 1, roleVersion: engRole.version }],
    })

    // Save custom Scale Profile + custom specialist
    const prof = store.dispatch('proj-v22', 'setArchitectureProfile', 'prof-1', {
      scaleTier: 'growth',
      deployMode: 'hybrid',
      qpsHint: '500 QPS · <800ms TTFT',
      primitiveCodes: ['P9', 'P10', 'P1'],
      customSpecialist: '客服话术合规专家：金融保险行业违禁词拦截',
    }) as { scaleTier: string; specialists: { code: string; name: string }[] }
    assert.equal(prof.scaleTier, 'growth')
    assert.equal(prof.specialists.length, 4)
    assert.ok(prof.specialists.some(s => s.code === 'CUSTOM' && s.name === '客服话术合规专家'))
    assert.ok(formatScaleProfilePrompt(store.getProjectArchitectureProfile('proj-v22')).includes('成长商用 SaaS'))

    // Trigger 2-beat Red-Team Review
    const started = store.dispatch('proj-v22', 'runRedTeamReview', 'rt-1', { targetKind: 'full', focus: '重点压测 TTFT 延迟与租户隔离' }) as { sessionId: string }
    assert.ok(started.sessionId)

    const sup = new Supervisor(store, dir)
    try {
      const deadline = Date.now() + 8000
      while (Date.now() < deadline) {
        const list = store.listRedTeamSessions('proj-v22')
        if (list[0]?.state === 'done') break
        await new Promise(r => setTimeout(r, 80))
      }
      const sessions = store.listRedTeamSessions('proj-v22')
      assert.equal(sessions[0].state, 'done')
      assert.equal(sessions[0].findings.length, 2)
      assert.ok(sessions[0].adr_response.includes('ADR-01'))

      const bd = store.board('proj-v22')
      assert.ok(bd.messages.some(m => String(m.body).startsWith('__AGENT__:redteam:')))
      assert.ok(bd.messages.some(m => String(m.body).startsWith('__AGENT__:adr:')))
      assert.ok(bd.artifacts.some(a => a.stage_id === '02-adr' && a.check_status === 'passed'))
      assert.ok(bd.stageReviews.some(r => r.reviewer_role === 'red_team'))
    } finally {
      await sup.close()
      store.close()
    }
  } finally {
    if (prevKey === undefined) delete process.env.V22_MOCK_KEY
    else process.env.V22_MOCK_KEY = prevKey
    srv.close()
    rmSync(dir, { recursive: true, force: true })
  }
})
