import { test } from 'node:test'
import assert from 'node:assert/strict'
import { mkdtempSync, rmSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { startApp } from '../src/server.ts'
import { renderStructuredPrdMarkdown } from '../src/team-store.ts'
import type { Spec } from '../src/contracts.ts'

test('v0.11 renders businessContext assumptions/guardrails, competitor benchmark matrix, and ASCII wireframes', () => {
  const spec: Spec = {
    description: '大麦演出票务系统 v0.11 方案。',
    rules: [{ repoId: 'app', baseline: 'abc', paths: ['src', 'docs'], anchors: [], checks: [{ repoId: 'app', id: 'verify', version: 1 }] }],
    scenarios: [],
    businessContext: {
      problemStatement: '演出抢票高峰期超卖、锁座僵死与选座不透明导致购票体验差。',
      targetUsers: '普通观演用户（buyer）与演出主办方运营（operator）',
      assumptions: ['假设 V1 面向单城单场 100 QPS 抢票', '假设仅电子票交付，不涉及纸质快递'],
      successMetrics: [
        { metric: '核心购票闭环转化率', target: '种子数据端到端下单成功率 100%', type: 'primary' },
        { metric: '同座位超卖率', target: '0%（50 并发争抢仅 1 人成功）', type: 'guardrail' },
      ],
    },
    competitorBenchmark: [
      {
        id: 'COMP-01',
        capability: '实时分区选座图',
        competitors: { '大麦网': '支持分区缩放与选座', '猫眼演出': '支持分区选座与价格色块' },
        ourApproach: 'HTML/CSS 矩形分区座位图 + 实时锁定/已售图例',
        recommendation: 'must',
        rationale: '选座核心体验标配',
        checked: true,
      },
      {
        id: 'COMP-02',
        capability: '缺货候补排队',
        competitors: { '大麦网': '支持回流票候补', '猫眼演出': '支持开票提醒' },
        ourApproach: '售罄场次登记候补队列，退票释放时按序通知',
        recommendation: 'optional',
        rationale: '提升回流票转化，可按需纳入 V1',
        checked: false,
      },
    ],
    wireframes: [
      {
        route: '/shows/:id/session/:sessionId/select',
        title: '分区选座与抢票页',
        actor: 'buyer',
        layout: [
          '+----------------------------------------------------+',
          '| [< 返回演出]   周杰伦演唱会 · 19:30场   [倒计时 15:00] |',
          '+----------------------------------------------------+',
          '| [舞台 STAGE]   图例: □可选 ■锁定 ✕已售               |',
          '|  VIP区:  □A1  ■A2  ✕A3  □A4                        |',
          '|  看台区: □B1  □B2  □B3  ✕B4                        |',
          '+----------------------------------------------------+',
          '| 已选: VIP A1 (¥1280)              [确认锁座并下单] |',
          '+----------------------------------------------------+',
        ].join('\n'),
        keyActions: ['点击可选座高亮并更新底部总价', '提交锁座冲突时提示 409 并刷新座位图'],
        states: ['全场售罄时展示售罄空态与返回演出列表按钮'],
      },
    ],
  }
  const md = renderStructuredPrdMarkdown(spec, 1)
  assert.match(md, /### 1\.1 待核实业务假设/)
  assert.match(md, /\[待核实\] 假设 V1 面向单城单场 100 QPS 抢票/)
  assert.match(md, /🛡️ 护栏指标/)
  assert.match(md, /### 1\.3 竞品能力对标矩阵/)
  assert.match(md, /大麦网 \| 猫眼演出/)
  assert.match(md, /COMP-02 \| \*\*缺货候补排队\*\*/)
  assert.match(md, /### 3\.3 核心页面交互规格与多态线框（Wireframes）/)
  assert.match(md, /```text\n\+----/)
})

test('v0.11 Gate 1 competitor selection auto-promotes newly checked optional capabilities into project_features', async () => {
  const base = mkdtempSync(join(tmpdir(), 'harness-v11-comp-'))
  const dataDir = join(base, 'data')
  const repoDir = join(base, 'damai')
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
        body: JSON.stringify({ action, commandId: `v11-${++seq}`, args, ...(projectId ? { projectId } : {}) }),
      })
      const d = await r.json()
      if (!r.ok) throw new Error(d.error)
      return d
    }

    const dev = await act('companyEmployee', { id: 'dev1', name: '阿远', roleId: 'engineering', concurrency: 2, expected: 0 })
    const ov = await get('/api/company')
    const rv = (r: string) => ov.roles.find((x: { id: string }) => x.id === r).version
    const issued = await act('companyIssue', {
      projectId: 'v11-damai', name: '大麦选型测试', goal: '测试竞品能力自选',
      rootDirectory: repoDir, autoInitRepo: true, autoPipeline: false,
      employees: [{ id: dev.id, revision: 1, roleVersion: rv('engineering') }],
    })

    const prop = await act('spec', {
      issueId: issued.issueId,
      description: '竞品选型测试方案',
      rules: [{ repoId: 'app', paths: ['src', 'docs'], anchors: [], checks: [{ id: 'verify', version: 1 }] }],
      scenarios: [],
      features: [{ id: 'F-01', title: '选座锁座', acceptance: '当买家锁座时系统必须原子更新' }],
      competitorBenchmark: [
        {
          id: 'COMP-01', capability: '实时选座图',
          competitors: { '大麦网': '支持', '猫眼演出': '支持' },
          ourApproach: '分区网格选座', recommendation: 'must', rationale: '核心标配', checked: true,
        },
        {
          id: 'COMP-02', capability: '缺货候补排队',
          competitors: { '大麦网': '支持回流候补', '猫眼演出': '仅提醒' },
          ourApproach: '售罄登记候补，退票按序通知', recommendation: 'optional', rationale: '可选增配', checked: false,
        },
      ],
    }, 'v11-damai')

    // Owner checks BOTH COMP-01 (must) AND COMP-02 (optional) at Gate 1!
    await act('approveAndDispatch', {
      id: prop.id,
      digest: prop.digest,
      gateMode: 'fast',
      selectedCompetitorCaps: ['COMP-01', 'COMP-02'],
    }, 'v11-damai')

    const board = await get('/api/board?project=v11-damai')
    const features = board.features as { id: string; title: string }[]
    assert.ok(features.some(f => f.id === 'F-COMP-02' && f.title === '缺货候补排队'), 'Optional competitor capability checked by owner must be auto-promoted to project_features')
    const prdArt = (board.artifacts as { stage_id: string; content: string }[]).find(a => a.stage_id === '01-prd')
    assert.ok(prdArt && prdArt.content.includes('✅ 已纳入') && prdArt.content.includes('F-COMP-02'))
  } finally {
    await app.close()
    rmSync(base, { recursive: true, force: true })
  }
})
