import { test } from 'node:test'
import assert from 'node:assert/strict'
import { createServer } from 'node:http'
import { mkdtempSync, rmSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { DESIGN_PRESETS, formatDesignPresetPrompt, resolveDesignPreset } from '../src/design-presets.ts'
import { TeamStore } from '../src/team-store.ts'
import { Supervisor } from '../src/runtime.ts'

test('v0.18 curated Design System presets resolve domain themes cleanly and enforce anti-patterns', () => {
  assert.equal(Object.keys(DESIGN_PRESETS).length, 5)
  assert.equal(resolveDesignPreset(undefined, '大麦演出深色舞台选座').id, 'dark-stage')
  assert.equal(resolveDesignPreset(undefined, 'ERP 进销存管理后台').id, 'ops-console')
  assert.equal(resolveDesignPreset(undefined, '消费电商商品卡片流').id, 'commerce-grid')
  assert.equal(resolveDesignPreset('editorial-warm', '').id, 'editorial-warm')
  const prompt = formatDesignPresetPrompt(DESIGN_PRESETS['dark-stage'])
  assert.ok(prompt.includes('#FF1268'))
  assert.ok(prompt.includes('#0B0E14'))
  assert.ok(prompt.includes('严禁紫粉霓虹渐变'))
})

test('v0.18 DM delegation build_prototype generates standalone interactive HTML, stores prototype & artifact, and attaches open_prototype action', async () => {
  const dir = mkdtempSync(join(tmpdir(), 'harness-v18-proto-'))
  let step = 0
  const srv = createServer((req, res) => {
    const chunks: Buffer[] = []
    req.on('data', c => chunks.push(c))
    req.on('end', () => {
      step++
      const content = step === 1
        ? '没问题！我立刻按 `dark-stage` 暗色舞台规范帮你生成可点击试玩的选座交互原型。\n\n```delegate\n{"action":"build_prototype","projectId":"proj-v18","themeId":"dark-stage","title":"大麦深色舞台选座原型","brief":"含座位三态、确认锁座弹层、15分钟倒计时与375px适配"}\n```'
        : '```html\n<!doctype html><html lang="zh-CN"><head><meta charset="utf-8"><title>大麦选座原型</title><style>:root{--bg-canvas:#0B0E14;--brand-primary:#FF1268}</style></head><body><h1>大麦选座交互原型</h1><button id="seat-a1">A1 可售</button><script>document.getElementById("seat-a1").onclick=()=>{document.title="已选A1"}</script></body></html>\n```'
      res.writeHead(200, { 'Content-Type': 'application/json' })
      res.end(JSON.stringify({
        id: `chatcmpl-v18-${step}`,
        model: 'mock-sora',
        choices: [{ index: 0, finish_reason: 'stop', message: { role: 'assistant', content } }],
        usage: { total_tokens: 180 },
      }))
    })
  })
  await new Promise<void>(done => srv.listen(0, '127.0.0.1', () => done()))
  const port = (srv.address() as { port: number }).port
  const prevKey = process.env.V18_MOCK_KEY
  process.env.V18_MOCK_KEY = 'mock-key-v18'
  try {
    const store = new TeamStore(join(dir, 'workspace.sqlite'))
    store.companyCommand('companyModelConnection', 'conn', {
      id: 'conn-v18', name: 'Mock', protocol: 'openai',
      baseUrl: `http://127.0.0.1:${port}/v1`, credentialEnv: 'V18_MOCK_KEY',
      defaultModel: 'mock-sora', applyAllRoles: true,
    })
    store.companyCommand('companyEmployee', 'emp-s', { id: 'emp-sora', name: 'Sora', roleId: 'design', concurrency: 1, expected: 0 })
    const overview = store.companyOverview()
    const designRole = overview.roles.find(r => r.id === 'design')!
    store.issueProject('issue-1', {
      projectId: 'proj-v18',
      name: 'v18 原型测试项目',
      rootDirectory: dir,
      goal: '验证私聊直接委派生成交互原型',
      employees: [{ id: 'emp-sora', revision: 1, roleVersion: designRole.version }],
    })

    store.companyCommand('companyMessage', 'dm-1', {
      employeeId: 'emp-sora',
      body: '帮我给 proj-v18 画一个可点击试玩的选座交互原型',
    })

    const sup = new Supervisor(store, dir)
    try {
      const deadline = Date.now() + 8000
      while (Date.now() < deadline) {
        const msgs = store.roomMessages('emp-sora')
        if (msgs[0]?.reply_state === 'done') break
        await new Promise(r => setTimeout(r, 80))
      }
      const msgs = store.roomMessages('emp-sora')
      assert.equal(msgs[0].reply_state, 'done')
      assert.ok(String(msgs[0].reply_body).includes('已为你生成可点击试玩的交互原型'))
      assert.equal(String(msgs[0].reply_body).includes('```delegate'), false)
      const actions = JSON.parse(String(msgs[0].reply_actions || '[]')) as { type: string; payload?: { id?: string } }[]
      const openAct = actions.find(a => a.type === 'open_prototype')
      assert.ok(openAct?.payload?.id, 'open_prototype action should carry generated prototype id')

      const proto = store.getUIPrototype(openAct.payload.id!)
      assert.ok(proto, 'prototype should be stored in ui_prototypes')
      assert.equal(proto.theme_id, 'dark-stage')
      assert.ok(proto.html.includes('<!doctype html>'))
      assert.ok(proto.html.includes('#FF1268'))

      const arts = store.board('proj-v18').artifacts
      assert.ok(arts.some(a => a.stage_id === '01-prototype'), 'prototype should also appear in project stage artifacts')
    } finally {
      await sup.close()
      store.close()
    }
  } finally {
    if (prevKey === undefined) delete process.env.V18_MOCK_KEY
    else process.env.V18_MOCK_KEY = prevKey
    srv.close()
    rmSync(dir, { recursive: true, force: true })
  }
})
