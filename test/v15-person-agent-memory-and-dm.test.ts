import { test } from 'node:test'
import assert from 'node:assert/strict'
import { createServer } from 'node:http'
import { mkdtempSync, readFileSync, rmSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { TeamStore } from '../src/team-store.ts'
import { Supervisor } from '../src/runtime.ts'

test('v0.15 Person Agent persona, cross-project personal memory, track-record stats, and @mention routing', () => {
  const dir = mkdtempSync(join(tmpdir(), 'harness-v15-'))
  try {
    const store = new TeamStore(join(dir, 'workspace.sqlite'))
    store.companyCommand('companyModelConnection', 'cmd-conn', {
      id: 'conn-v15',
      name: 'MockConn',
      protocol: 'openai',
      baseUrl: 'https://api.example.invalid/v1',
      credentialEnv: 'TEST_KEY',
      defaultModel: 'deepseek-v4-pro',
      applyAllRoles: true,
    })
    store.companyCommand('companyEmployee', 'cmd-emp-prod', {
      id: 'emp-gu',
      name: '小顾',
      roleId: 'product',
      concurrency: 1,
      expected: 0,
      specialty: '竞品调研、EARS 验收、高并发票务产品',
      persona: '先调研后拍板，拒绝空话，所有方案必带竞品对比。',
    })
    store.companyCommand('companyEmployee', 'cmd-emp-ui', {
      id: 'emp-suhe',
      name: '苏禾',
      roleId: 'design',
      concurrency: 1,
      expected: 0,
      specialty: '高密度电商视觉、暗色舞台交互、WCAG 对比度',
      persona: '审美克制严谨，坚决拒绝廉价紫粉渐变。',
    })
    // Save cross-project personal memory for 苏禾
    const savedMem = store.companyCommand('companyEmployeeMemory', 'cmd-mem-1', {
      employeeId: 'emp-suhe',
      kind: 'preference',
      title: '暗色对比度红线',
      body: '深色画布正文对比度必须 ≥4.5:1，金额与倒计时统一 tabular-nums。',
      pinned: true,
    }) as { id: string }
    assert.ok(savedMem.id)

    const overview = store.companyOverview()
    const suhe = overview.employees.find(e => e.id === 'emp-suhe')!
    assert.equal(suhe.specialty, '高密度电商视觉、暗色舞台交互、WCAG 对比度')
    assert.equal(suhe.persona, '审美克制严谨，坚决拒绝廉价紫粉渐变。')
    assert.equal(overview.employeeMemories.filter(m => m.employee_id === 'emp-suhe').length, 1)

    const roles = overview.roles
    const prodRole = roles.find(r => r.id === 'product')!
    const uiRole = roles.find(r => r.id === 'design')!
    const root = mkdtempSync(join(dir, 'proj-'))
    const issued = store.issueProject('cmd-issue', {
      projectId: 'proj-v15',
      name: 'v15 协同测试项目',
      rootDirectory: root,
      goal: '测试跨项目个人记忆与群聊 @点名',
      employees: [
        { id: 'emp-gu', revision: 1, roleVersion: prodRole.version },
        { id: 'emp-suhe', revision: 1, roleVersion: uiRole.version },
      ],
    }) as { issueId: string }

    // Record a stage review by 苏禾 with 2 high findings and verify employeeStats picks it up
    store.saveStageReview('proj-v15', issued.issueId, {
      stageId: '01-prd',
      targetKind: 'proposal',
      targetId: 'prop-1',
      reviewerRole: 'design',
      reviewerName: '苏禾',
      verdict: 'changes_requested',
      summary: '需补齐确认弹层与对比度',
      findings: [
        { severity: 'high', title: '缺确认弹层', detail: '防误触' },
        { severity: 'high', title: '孤岛订单页', detail: '补返程入口' },
      ],
    })
    const stats = store.computeEmployeeStats()
    assert.equal(stats['emp-suhe'].projectsCount, 1)
    assert.equal(stats['emp-suhe'].reviewsCount, 1)
    assert.equal(stats['emp-suhe'].highFindingsCount, 2)
    assert.equal(stats['emp-suhe'].memoriesCount, 1)

    // Verify personal memory is injected into ui_design analysis packet
    const uiMember = store.findPeerReviewerConnection('proj-v15', ['design'])!
    const asked = store.dispatch('proj-v15', 'ask', 'cmd-ask-ui', {
      kind: 'ui_design',
      memberId: uiMember.memberId,
      issueId: issued.issueId,
    }) as { id: string }
    const claimedAsk = store.claimAnalysis(asked.id)!
    assert.ok(claimedAsk.prompt.includes('暗色对比度红线'), 'personal memory must be injected into analysis prompt')
    assert.ok(claimedAsk.prompt.includes('审美克制严谨'), 'persona must be injected into analysis prompt')
    store.settleAnalysis(asked.id, 1, { state: 'done', output: 'done', detail: 'ok' })

    // Verify @苏禾 mention in project group chat routes reply directly to 苏禾 (not 小顾)
    store.dispatch('proj-v15', 'post', 'cmd-mention', {
      kind: 'note',
      body: '@苏禾 帮我看看深色舞台选座页的对比度',
    })
    const claimed = store.claimReply()!
    assert.equal(claimed.driver.name, '苏禾', '@苏禾 must route group chat reply directly to 苏禾')
    assert.ok(claimed.prompt.includes('暗色对比度红线'), 'DM/chat reply prompt must include personal memory')

    // Verify chat bubble Markdown table + memory badge + zero inline styles across messenger.js and unified markdown.js
    const messengerJs = readFileSync(new URL('../src/ui/messenger.js', import.meta.url), 'utf8')
    const markdownJs = readFileSync(new URL('../src/ui/markdown.js', import.meta.url), 'utf8')
    assert.ok(markdownJs.includes('function renderChatMarkdown('), 'renderChatMarkdown should exist in unified markdown.js')
    assert.ok(markdownJs.includes('class="chat-table"'), 'chat Markdown table support should exist')
    assert.ok(markdownJs.includes('class="chat-mem-badge"'), 'memory badge styling should exist')
    assert.equal(messengerJs.includes('style="'), false, 'src/ui/messenger.js must contain zero inline styles')
    assert.equal(markdownJs.includes('style="'), false, 'src/ui/markdown.js must contain zero inline styles')

    store.close()
  } finally {
    rmSync(dir, { recursive: true, force: true })
  }
})

test('v0.15 Person Agent DM auto-persists learned memories from ```memories``` block during live reply', async () => {
  const dir = mkdtempSync(join(tmpdir(), 'harness-v15-dm-'))
  const srv = createServer((req, res) => {
    const chunks: Buffer[] = []
    req.on('data', c => chunks.push(c))
    req.on('end', () => {
      res.writeHead(200, { 'Content-Type': 'application/json' })
      res.end(JSON.stringify({
        id: 'chatcmpl-v15',
        model: 'mock-ui-model',
        choices: [{
          index: 0,
          finish_reason: 'stop',
          message: {
            role: 'assistant',
            content: '明白！我已记下你的深色主题与 `#FF1268` 主色偏好，后续所有项目都会直接套用。\n\n```memories\n[{"kind":"preference","title":"主色与去紫粉渐变规范","body":"主色优先高辨识度品牌红 #FF1268，禁止紫粉霓虹渐变","pinned":true}]\n```',
          },
        }],
        usage: { total_tokens: 120 },
      }))
    })
  })
  await new Promise<void>(done => srv.listen(0, '127.0.0.1', () => done()))
  const port = (srv.address() as { port: number }).port
  const prevKey = process.env.V15_MOCK_KEY
  process.env.V15_MOCK_KEY = 'mock-key-v15'
  try {
    const store = new TeamStore(join(dir, 'workspace.sqlite'))
    store.companyCommand('companyModelConnection', 'cmd-conn', {
      id: 'conn-mock',
      name: 'MockOpenAI',
      protocol: 'openai',
      baseUrl: `http://127.0.0.1:${port}/v1`,
      credentialEnv: 'V15_MOCK_KEY',
      defaultModel: 'mock-ui-model',
      applyAllRoles: true,
    })
    store.companyCommand('companyEmployee', 'cmd-emp', {
      id: 'emp-suhe',
      name: '苏禾',
      roleId: 'design',
      concurrency: 1,
      expected: 0,
    })
    store.companyCommand('companyMessage', 'cmd-dm-1', {
      employeeId: 'emp-suhe',
      body: '记住：主色优先品牌红 #FF1268，千万别用紫粉霓虹渐变',
    })
    const sup = new Supervisor(store, dir)
    try {
      const deadline = Date.now() + 8000
      while (Date.now() < deadline) {
        const msgs = store.roomMessages('emp-suhe')
        if (msgs[0]?.reply_state === 'done') break
        await new Promise(r => setTimeout(r, 80))
      }
      const msgs = store.roomMessages('emp-suhe')
      assert.equal(msgs[0].reply_state, 'done')
      assert.ok(String(msgs[0].reply_body).includes('🧠 已写入个人跨项目记忆'), 'reply should show memory confirmation badge')
      assert.equal(String(msgs[0].reply_body).includes('```memories'), false, 'raw memories JSON fence should be stripped')
      const mems = store.listEmployeeMemories('emp-suhe')
      assert.equal(mems.length, 1)
      assert.equal(mems[0].title, '主色与去紫粉渐变规范')
      assert.equal(mems[0].pinned, true)
    } finally {
      await sup.close()
      store.close()
    }
  } finally {
    if (prevKey === undefined) delete process.env.V15_MOCK_KEY
    else process.env.V15_MOCK_KEY = prevKey
    srv.close()
    rmSync(dir, { recursive: true, force: true })
  }
})
