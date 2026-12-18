import { test } from 'node:test'
import assert from 'node:assert/strict'
import { createServer } from 'node:http'
import { mkdtempSync, rmSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { ETHAN_AI_ARCHITECTURE_SOP, formatArchitecturePanoramaPrompt } from '../src/design-presets.ts'
import { TeamStore } from '../src/team-store.ts'
import { Supervisor } from '../src/runtime.ts'

test('v0.21 Ethan AI Architecture SOP injects into Ethan private prompt and stays isolated from other employees', () => {
  const dir = mkdtempSync(join(tmpdir(), 'harness-v21-sop-'))
  try {
    const store = new TeamStore(join(dir, 'workspace.sqlite'))
    try {
      store.companyCommand('companyEmployee', 'emp-e', { id: 'emp-ethan', name: 'Ethan', roleId: 'engineering', concurrency: 2, expected: 0 })
      store.companyCommand('companyEmployee', 'emp-s', { id: 'emp-sora', name: 'Sora', roleId: 'design', concurrency: 1, expected: 0 })

      store.companyCommand('companyEmployeeKnowledge', 'kb-ethan-ai-sop', {
        employeeId: 'emp-ethan',
        kind: ETHAN_AI_ARCHITECTURE_SOP.kind,
        title: ETHAN_AI_ARCHITECTURE_SOP.title,
        content: ETHAN_AI_ARCHITECTURE_SOP.content,
        enabled: true,
      })

      const ethanPrompt = store.renderEmployeePersonaPrompt('emp-ethan')
      assert.ok(ethanPrompt.includes('商业级 AI 应用与多 Agent 系统架构 SOP'))
      assert.ok(ethanPrompt.includes('<800ms TTFT'))
      assert.ok(ethanPrompt.includes('Cross-Encoder 精排'))

      const soraPrompt = store.renderEmployeePersonaPrompt('emp-sora')
      assert.equal(soraPrompt.includes('商业级 AI 应用与多 Agent 系统架构 SOP'), false)

      const archSpec = formatArchitecturePanoramaPrompt()
      assert.ok(archSpec.includes('arch-panorama'))
      assert.ok(archSpec.includes('同步快路径 <800ms'))
    } finally {
      store.close()
    }
  } finally {
    rmSync(dir, { recursive: true, force: true })
  }
})

test('v0.21 DM build_architecture validates truncated HTML, auto-repairs, stores arch-panorama & 02-architecture artifact', async () => {
  const dir = mkdtempSync(join(tmpdir(), 'harness-v21-arch-'))
  let step = 0
  const srv = createServer((req, res) => {
    const chunks: Buffer[] = []
    req.on('data', c => chunks.push(c))
    req.on('end', () => {
      step++
      let content = ''
      if (step === 1) {
        content = '收到！我立刻为你绘制商业级可点击钻取的全景架构图。\n\n```delegate\n{"action":"build_architecture","projectId":"proj-v21","title":"智答 AI 客服系统总体架构全景图","brief":"含三栏安全/运维贯穿、快慢路径切换与模块钻取抽屉"}\n```'
      } else if (step === 2) {
        // Deliberately truncated HTML to prove validatePrototypeHtml catches & triggers compact retry!
        content = '<!doctype html><html lang="zh-CN"><body><h1>Truncated</h1><script>document.getElementById("x").addEventListener("'
      } else {
        content = '```html\n<!doctype html><html lang="zh-CN"><head><meta charset="utf-8"><title>智答架构全景图</title><style>:root{--accent-core:#0F62FE}</style></head><body><h1>智答 AI 客服系统总体架构全景图</h1><button id="node-rag">L4 RAG 知识层</button><div id="drawer"></div><script>document.getElementById("node-rag").onclick=()=>{document.getElementById("drawer").textContent="Top50->RRF->Top5"}</script></body></html>\n```'
      }
      res.writeHead(200, { 'Content-Type': 'application/json' })
      res.end(JSON.stringify({
        id: `chatcmpl-v21-${step}`,
        model: 'mock-ethan',
        choices: [{ index: 0, finish_reason: 'stop', message: { role: 'assistant', content } }],
        usage: { total_tokens: 150 },
      }))
    })
  })
  await new Promise<void>(done => srv.listen(0, '127.0.0.1', () => done()))
  const port = (srv.address() as { port: number }).port
  const prevKey = process.env.V21_MOCK_KEY
  process.env.V21_MOCK_KEY = 'mock-key-v21'
  try {
    const store = new TeamStore(join(dir, 'workspace.sqlite'))
    store.companyCommand('companyModelConnection', 'conn', {
      id: 'conn-v21', name: 'Mock', protocol: 'openai',
      baseUrl: `http://127.0.0.1:${port}/v1`, credentialEnv: 'V21_MOCK_KEY',
      defaultModel: 'mock-ethan', applyAllRoles: true,
    })
    store.companyCommand('companyEmployee', 'emp-e', { id: 'emp-ethan', name: 'Ethan', roleId: 'engineering', concurrency: 2, expected: 0 })
    const overview = store.companyOverview()
    const engRole = overview.roles.find(r => r.id === 'engineering')!
    store.issueProject('issue-v21', {
      projectId: 'proj-v21',
      name: 'v21 架构全景图测试项目',
      rootDirectory: dir,
      goal: '验证 build_architecture 可交互架构全景图与截断自动修复门禁',
      employees: [{ id: 'emp-ethan', revision: 1, roleVersion: engRole.version }],
    })

    store.companyCommand('companyMessage', 'dm-arch-1', {
      employeeId: 'emp-ethan',
      body: '帮我给 proj-v21 画一张商业级可点击钻取的总体架构全景图',
    })

    const sup = new Supervisor(store, dir)
    try {
      const deadline = Date.now() + 8000
      while (Date.now() < deadline) {
        const msgs = store.roomMessages('emp-ethan')
        if (msgs[0]?.reply_state === 'done') break
        await new Promise(r => setTimeout(r, 80))
      }
      assert.equal(step, 3, 'should have executed 1 DM turn + 1 truncated arch + 1 auto-repair arch pass')
      const msgs = store.roomMessages('emp-ethan')
      assert.equal(msgs[0].reply_state, 'done')
      assert.ok(String(msgs[0].reply_body).includes('商业级架构全景图'))
      const actions = JSON.parse(String(msgs[0].reply_actions || '[]')) as { type: string; payload?: { id?: string } }[]
      const openAct = actions.find(a => a.type === 'open_prototype')
      assert.ok(openAct?.payload?.id)

      const arch = store.getUIPrototype(openAct.payload.id!)
      assert.ok(arch)
      assert.equal(arch.theme_id, 'arch-panorama')
      assert.ok(arch.html.trim().endsWith('</html>'))
      assert.ok(arch.html.includes('Top50->RRF->Top5'))

      const arts = store.board('proj-v21').artifacts
      assert.ok(arts.some(a => a.stage_id === '02-architecture' && a.check_status === 'passed'))
    } finally {
      await sup.close()
      store.close()
    }
  } finally {
    if (prevKey === undefined) delete process.env.V21_MOCK_KEY
    else process.env.V21_MOCK_KEY = prevKey
    srv.close()
    rmSync(dir, { recursive: true, force: true })
  }
})
