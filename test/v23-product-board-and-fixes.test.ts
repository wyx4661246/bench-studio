import test from 'node:test'
import assert from 'node:assert/strict'
import { mkdtempSync, mkdirSync, rmSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { createServer } from 'node:http'
import { TeamStore } from '../src/team-store.ts'
import { Supervisor } from '../src/runtime.ts'
import { composeProductSpecialistsForGoal } from '../src/specialists.ts'
import { extractJsonObject } from '../src/analysis-loop.ts'

test('v0.23 composeProductSpecialistsForGoal separates 4 orthogonal product lenses from P1-P10 architecture', () => {
  const specs = composeProductSpecialistsForGoal('企业级多租户智能客服系统：RAG 问答、5级转人工、坐席工作台与工单')
  assert.equal(specs.length, 4)
  assert.deepEqual(specs.map(s => s.code), ['PROD-DOMAIN', 'PROD-BIZ', 'PROD-SCOPE', 'PROD-POLICY'])
  assert.match(specs[0].name, /AI 客服与工单/)
  assert.match(specs[2].focus, /MVP 砍刀/)
})

test('v0.23 extractJsonObject unwraps leaked DeepSeek DSML tool_calls markup', () => {
  const leaked = [
    '先输出完整 JSON：',
    '<｜｜DSML｜｜tool_calls>',
    '<｜｜DSML｜｜invoke name="write_file">',
    '<｜｜DSML｜｜parameter name="path" string="true">prd.json</｜｜DSML｜｜parameter>',
    '<｜｜DSML｜｜parameter name="content" string="true">{"description":"智能客服 PRD","rules":[]}</｜｜DSML｜｜parameter>',
    '</｜｜DSML｜｜invoke>',
    '</｜｜DSML｜｜tool_calls>',
  ].join('\n')
  const parsed = extractJsonObject(leaked)
  assert.equal(parsed.description, '智能客服 PRD')
  assert.deepEqual(parsed.rules, [])
})

test('v0.23 2-beat runProductReview executes Gate 1 Product Advisory Board -> Maya Scope Cut without overwriting Ethan ADR', async () => {
  const dir = mkdtempSync(join(tmpdir(), 'bench-v23-'))
  const repoDir = join(dir, 'repo')
  mkdirSync(repoDir, { recursive: true })

  let callCount = 0
  const mockLlm = createServer(async (req, res) => {
    const chunks: Buffer[] = []
    for await (const c of req) chunks.push(c as Buffer)
    callCount++
    res.writeHead(200, { 'Content-Type': 'application/json' })
    if (callCount === 1) {
      res.end(JSON.stringify({
        model: 'mock-v23',
        choices: [{
          finish_reason: 'stop',
          message: {
            content: JSON.stringify({
              summary: 'V1 同时铺三渠道导致范围膨胀，且 AI 拦截率未绑定 CSAT 护栏存在刷指标风险。',
              findings: [
                {
                  specialist: '场景体验与范围克制专家（JTBD）',
                  dimension: '范围克制',
                  severity: 'high',
                  title: 'V1 企微与 App SDK 应砍出首版，聚焦 Web Widget 跑通闭环',
                  detail: '首版同时接三渠道会拖慢核心坐席工作台与转人工交接包打磨，建议 V1 仅做 Web Widget + 三栏坐席台。',
                },
                {
                  specialist: '商业化与指标专家',
                  dimension: '商业指标',
                  severity: 'high',
                  title: 'AI 采纳率/拦截率缺少 CSAT 反向护栏',
                  detail: '单一考核拦截率会诱发机器人死拦转人工，必须绑定 24h 二次求助率与 CSAT >= 4.5 护栏。',
                },
              ],
            }),
          },
        }],
      }))
      return
    }
    res.end(JSON.stringify({
      model: 'mock-v23',
      choices: [{
        finish_reason: 'stop',
        message: {
          content: [
            '### Maya 范围拍板',
            '- ✅ 采纳进 V1：AI 拦截率强制绑定 CSAT>=4.5 护栏指标。',
            '- ✂️ 砍出 V1 延至 V2：App SDK 与企微渠道延后，V1 聚焦 Web Widget + 三栏坐席工作台。',
            '',
            '| 模块/能力 | 决策 | 业务理由 |',
            '|---|---|---|',
            '| Web Widget + 三栏坐席台 | V1 必做 | 最短闭环验证 AI-Human 协同 |',
            '| App SDK / 企微接入 | V2 延期 | 避免首版多渠道适配稀释核心体验 |',
          ].join('\n'),
        },
      }],
    }))
  })

  await new Promise<void>(resolve => mockLlm.listen(0, '127.0.0.1', () => resolve()))
  const port = (mockLlm.address() as { port: number }).port

  const store = new TeamStore(join(dir, 'bench.sqlite'))
  try {
    store.companyCommand('companyModelConnection', 'conn-1', {
      id: 'mock-conn',
      name: 'Mock Gateway',
      protocol: 'openai',
      baseUrl: `http://127.0.0.1:${port}/v1`,
      credentialEnv: '',
      defaultModel: 'mock-v23',
      thinking: false,
      applyAllRoles: true,
    })
    store.companyCommand('companyEmployee', 'emp-prod', {
      id: 'emp-maya', roleId: 'product', expected: 0, name: 'Maya', concurrency: 1,
    })
    store.companyCommand('companyEmployee', 'emp-dev', {
      id: 'emp-ethan', roleId: 'engineering', expected: 0, name: 'Ethan', concurrency: 1,
    })

    const overview = store.companyOverview()
    const empSpecs = overview.employees.map(e => ({
      id: String(e.id),
      revision: Number(e.revision),
      roleVersion: Number(overview.roles.find(r => r.id === e.role_id)?.version ?? 1),
    }))
    store.issueProject('issue-1', {
      projectId: 'proj-v23',
      name: '智能客服系统',
      rootDirectory: repoDir,
      employees: empSpecs,
      goal: '企业级多租户智能客服系统（RAG 问答 + 转人工 + 坐席工作台 + 工单）',
      autoInitRepo: true,
    })

    // Seed existing Ethan ADR summary to verify Gate 1 product review does NOT overwrite it
    store.dispatch('proj-v23', 'setArchitectureProfile', 'arch-1', {
      scaleTier: 'growth', deployMode: 'hybrid', primitiveCodes: ['P1', 'P9'],
      adrSummary: 'EXISTING_ETHAN_ADR',
    })

    const started = store.dispatch('proj-v23', 'runProductReview', 'pr-1', {
      focus: '请重点审视 V1 范围是否过大',
    }) as { sessionId: string; targetKind: string; specialists: string[] }
    assert.equal(started.targetKind, 'prd')
    assert.equal(started.specialists.length, 4)

    const sup = new Supervisor(store, dir)
    try {
      const deadline = Date.now() + 8000
      while (Date.now() < deadline) {
        const list = store.listRedTeamSessions('proj-v23')
        if (list[0]?.state === 'done' || list[0]?.state === 'failed') break
        await new Promise(r => setTimeout(r, 80))
      }
    } finally {
      await sup.close()
    }

    const board = store.board('proj-v23')
    const prodSess = board.redTeamSessions.find(s => s.id === started.sessionId)
    assert.equal(prodSess?.state, 'done')
    assert.equal(prodSess?.target_kind, 'prd')
    assert.equal(prodSess?.findings.length, 2)
    assert.match(prodSess?.adr_response ?? '', /V1 必做/)

    // Ethan's ADR summary remained intact
    assert.equal(board.architectureProfile.adrSummary, 'EXISTING_ETHAN_ADR')

    // 01-product-review artifact & product_board review & chat cards created
    const art = board.artifacts.find(a => a.stage_id === '01-product-review')
    assert.ok(art, '01-product-review artifact should be saved')
    assert.match(art.content, /范围砍刀/)
    assert.ok(board.stageReviews.some(r => r.reviewer_role === 'product_board'))
    assert.ok(board.messages.some(m => String(m.body).startsWith('__AGENT__:prodreview:')))
    assert.ok(board.messages.some(m => String(m.body).startsWith('__AGENT__:prddecision:')))
  } finally {
    store.close()
    await new Promise<void>(resolve => mockLlm.close(() => resolve()))
    rmSync(dir, { recursive: true, force: true })
  }
})
