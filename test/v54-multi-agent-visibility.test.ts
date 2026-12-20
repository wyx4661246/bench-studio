import assert from 'node:assert/strict'
import { mkdtempSync, readFileSync, rmSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import test from 'node:test'
import { extractReplyMeta } from '../src/company-store.ts'
import { DEMO_PROJECT_ID } from '../src/demo-seed.ts'
import { startApp } from '../src/server.ts'
import { TeamStore } from '../src/team-store.ts'

test('v54: extractReplyMeta whitelists safe telemetry and strips raw credentials or prompts', () => {
  const meta = extractReplyMeta(JSON.stringify({
    title: 'Product Mgr',
    tool_profile: 'readonly',
    autonomy_level: 'principal',
    web_access: 1,
    routeReason: 'Product Gate 0 Clarification',
    contextCounts: { memories: 2, knowledge: 3, ownerPrefs: 1 },
    secret_ciphertext: 'DO_NOT_LEAK',
    apiKey: 'sk-secret',
    instructions: 'massive internal system prompt',
  }))
  assert.ok(meta)
  assert.equal(meta.roleTitle, 'Product Mgr')
  assert.equal(meta.toolProfile, 'readonly')
  assert.equal(meta.autonomyLevel, 'principal')
  assert.equal(meta.webAccess, true)
  assert.equal(meta.routeReason, 'Product Gate 0 Clarification')
  assert.deepEqual(meta.contextCounts, { memories: 2, knowledge: 3, ownerPrefs: 1 })
  assert.equal((meta as Record<string, unknown>).secret_ciphertext, undefined)
  assert.equal((meta as Record<string, unknown>).apiKey, undefined)
  assert.equal((meta as Record<string, unknown>).instructions, undefined)
  assert.equal(extractReplyMeta('{}'), null)
})

test('v54: roomMessages and project board attach reply_meta without leaking raw reply_snapshot', () => {
  const root = mkdtempSync(join(tmpdir(), 'harness-v54-meta-'))
  const store = new TeamStore(join(root, 'db'))
  try {
    store.companyCommand('companyEmployee', 'hire-maya', {
      id: 'emp-maya',
      roleId: 'product',
      name: 'Maya',
      concurrency: 2,
      expected: 0,
      autonomyLevel: 'principal',
      webAccess: true,
    })
    store.companyCommand('companyConnection', 'conn-maya', {
      roleId: 'product',
      adapter: 'opencode',
      credentialEnv: 'TEST_KEY',
      executable: '/bin/echo',
      version: '1.0',
      probe: {},
    })
    store.saveOwnerPreference({
      category: 'product',
      title: 'Scope Discipline',
      body: 'Keep V1 tiny and verifiable.',
    })
    store.saveEmployeeMemory('emp-maya', {
      kind: 'lesson',
      title: 'Clarify Before Coding',
      body: 'Run Gate 0 questions first.',
    })
    store.saveEmployeeKnowledge('emp-maya', {
      kind: 'checklist',
      title: 'PRD QA Checklist',
      content: 'All features use EARS syntax.',
    })

    const stats = store.getEmployeeContextStats('emp-maya')
    assert.deepEqual(stats, { memories: 1, knowledge: 1, ownerPrefs: 1 })

    store.companyCommand('companyMessage', 'msg-1', { body: '@Maya Audit scope' })
    const claimed = store.claimReply()
    assert.ok(claimed)
    store.settleReply(claimed.id, 'done', 'Audited scope with SOP + memory.')

    const room = store.roomMessages(null)
    assert.equal(room.length, 1)
    assert.equal(room[0].reply_snapshot, undefined)
    const meta = room[0].reply_meta as Record<string, unknown>
    assert.ok(meta)
    assert.equal(meta.autonomyLevel, 'principal')
    assert.deepEqual(meta.contextCounts, { memories: 1, knowledge: 1, ownerPrefs: 1 })
  } finally {
    store.close()
    rmSync(root, { recursive: true, force: true })
  }
})

test('v54: demo seed populates multi-agent capabilities, reviews, reply_meta, and UI team-view passes strict CSP', async () => {
  const dataDir = mkdtempSync(join(tmpdir(), 'harness-v54-ui-'))
  const origHome = process.env.HOME
  process.env.HOME = dataDir
  const app = await startApp(dataDir, 0)
  try {
    const html = await (await fetch(`${app.url}/`)).text()
    const tokenMatch = html.match(/<meta\s+name="harness-session"\s+content="([^"]+)"/i)
    const token = tokenMatch?.[1] ?? ''
    assert.ok(token, 'harness-session token should be present in index HTML')

    const headers = {
      'x-harness-session': token,
      'x-harness-studio': 'default',
      'Content-Type': 'application/json',
      Origin: app.url,
    }
    const seedRes = await fetch(`${app.url}/api/action`, {
      method: 'POST',
      headers,
      body: JSON.stringify({ action: 'loadDemoProject', commandId: 'v54-demo-seed', args: {} }),
    })
    assert.equal(seedRes.status, 200)
    const seedData = await seedRes.json() as { projectId: string }
    assert.equal(seedData.projectId, DEMO_PROJECT_ID)

    const companyRes = await fetch(`${app.url}/api/company`, { headers })
    assert.equal(companyRes.status, 200)
    const overview = await companyRes.json() as {
      employees: { id: string; name: string }[]
      employeeMemories: unknown[]
      employeeKnowledge: unknown[]
      ownerPreferences: unknown[]
    }
    assert.equal(overview.employees.length, 5)
    assert.ok(overview.employeeMemories.length >= 4)
    assert.ok(overview.employeeKnowledge.length >= 3)
    assert.ok(overview.ownerPreferences.length >= 1)

    const boardRes = await fetch(`${app.url}/api/board?project=${DEMO_PROJECT_ID}`, { headers })
    assert.equal(boardRes.status, 200)
    const board = await boardRes.json() as {
      stageReviews: { id: string; reviewer_role: string }[]
      messages: { id: string; body: string; reply_meta?: Record<string, unknown> | null }[]
    }
    assert.ok(board.stageReviews.some(r => r.id === 'rev-demo-claire-m1' && r.reviewer_role === 'qa'))
    const msg1 = board.messages.find(m => m.id === 'msg-demo-1')
    assert.ok(msg1 && msg1.reply_meta)
    assert.equal(msg1.reply_meta.toolProfile, 'readonly')
    assert.equal(msg1.reply_meta.autonomyLevel, 'principal')

    const tvRes = await fetch(`${app.url}/team-view.js`)
    assert.equal(tvRes.status, 200)
    assert.match(tvRes.headers.get('content-type') || '', /javascript/)
    const tvJs = await tvRes.text()
    assert.match(tvJs, /export function renderProjectRelayStrip/)
    assert.match(tvJs, /export function renderTeamCommandView/)

    const o3Res = await fetch(`${app.url}/office-3d.js`)
    assert.equal(o3Res.status, 200)
    assert.match(o3Res.headers.get('content-type') || '', /javascript/)
    const o3Js = await o3Res.text()
    assert.match(o3Js, /export function extractOfficeSceneSnapshot/)
    assert.match(o3Js, /export function mountOffice3DCanvas/)

    const uiFiles = [
      'app.js',
      'team-view.js',
      'office-3d.js',
      'build-view.js',
      'messenger.js',
      'files-view.js',
      'cmdk.js',
      'company.js',
      'diagrams.js',
      'markdown.js',
      'ui-kit.js',
      'i18n.js',
      'index.html',
    ]
    for (const file of uiFiles) {
      const text = readFileSync(join(process.cwd(), 'src', 'ui', file), 'utf8')
      assert.ok(!/\sstyle\s*=/.test(text), `${file} must contain zero inline style= attributes (strict CSP)`)
      if (file.endsWith('.js')) {
        assert.ok(!/\.style\./.test(text), `${file} must contain zero .style. mutations (strict CSP)`)
      }
    }

    const appJs = readFileSync(join(process.cwd(), 'src', 'ui', 'app.js'), 'utf8')
    assert.match(appJs, /renderTeamCommandView/)
    assert.match(appJs, /renderProjectRelayStrip/)
    assert.match(appJs, /mountOffice3DCanvas/)
    assert.match(appJs, /dsh-lobby-agents/)

    const messengerJs = readFileSync(join(process.cwd(), 'src', 'ui', 'messenger.js'), 'utf8')
    assert.match(messengerJs, /dsh-reply-meta/)
    assert.match(messengerJs, /renderCompactOfficeChat/)
  } finally {
    process.env.HOME = origHome
    await app.close()
    rmSync(dataDir, { recursive: true, force: true })
  }
})

test('v55: extractOfficeSceneSnapshot maps roles into architectural zones, handoffs & Ask gate flags', async () => {
  const { extractOfficeSceneSnapshot } = await import('../src/ui/office-3d.js')
  const snap = extractOfficeSceneSnapshot({
    roster: [
      { member: { id: 'm1', name: 'Maya' }, emp: { id: 'e1' }, companyRoleId: 'product', roleTitle: 'Product', toolProfile: 'readonly', tierShort: 'L3', isActive: false, activeLabel: '', stats: {} },
      { member: { id: 'm2', name: 'Ethan' }, emp: { id: 'e2' }, companyRoleId: 'engineering', roleTitle: 'Eng', toolProfile: 'scoped_write', tierShort: 'L1', isActive: true, activeLabel: '', stats: {} },
      { member: { id: 'm3', name: 'Claire' }, emp: { id: 'e3' }, companyRoleId: 'qa', roleTitle: 'QA', toolProfile: 'qa_verify', tierShort: 'L3', isActive: false, activeLabel: '', stats: { highFindingsCount: 2 } },
    ],
    board: {
      project: { name: 'Demo Office' },
      toolApprovals: [{ id: 'ap1', status: 'pending', tool_name: 'edit_file' }],
      messages: [{ id: 'msg1', member_id: 'm1', body: 'Handing off to @Ethan', reply_name: 'Maya', reply_body: 'Check @Ethan build' }],
      stageReviews: [],
      featureSummary: { total: 3, passing: 2 },
    },
    liveTraceEvents: [{ kind: 'tool', body: 'edit_file src/server.mjs' }],
  })
  assert.equal(snap.agents.length, 3)
  assert.equal(snap.pendingAskCount, 1)
  const ethan = snap.agents.find((a: { name: string }) => a.name === 'Ethan')
  assert.ok(ethan)
  assert.equal(ethan.zone, 'build')
  assert.equal(ethan.hasPendingAsk, true)
  assert.equal(ethan.activeBubble, 'edit_file src/server.mjs')
  const claire = snap.agents.find((a: { name: string }) => a.name === 'Claire')
  assert.equal(claire?.zone, 'qa')
  assert.equal(claire?.highCatches, 2)
  assert.equal(snap.handoffs.length, 1)
  assert.equal(snap.handoffs[0].fromId, 'm1')
  assert.equal(snap.handoffs[0].toId, 'm2')
  assert.equal(typeof snap.handoffs[0].label, 'string')
  assert.ok(snap.handoffs[0].label.length > 0)
})

test('v55: renderInlineMarkdown preserves balanced <code> tags around @mentions and EN i18n covers dynamic replies/composer', async () => {
  const { renderInlineMarkdown } = await import('../src/ui/markdown.js')
  const { translatePhraseToEn } = await import('../src/ui/i18n.js')

  const rendered = renderInlineMarkdown('Triggered `@Claire` (`qa_verify`) and `@Ethan`.', { mode: 'chat' })
  const openCode = (rendered.match(/<code\b/g) || []).length
  const closeCode = (rendered.match(/<\/code>/g) || []).length
  assert.equal(openCode, 3)
  assert.equal(closeCode, 3)
  assert.ok(!rendered.includes('</code<'))
  assert.ok(!rendered.includes('</code</span>'))

  const samplePhrases = [
    '回复失败 · 请在全局配置添加模型连接（或在团队设置连接执行器），再重新发送。',
    '显式 @Maya 点名直达',
    '工作区内协同',
    '待配置模型',
    '产品经理 · readonly · claude-sonnet-4-5',
    '发给 Support Copilot (Demo)…（支持按专业自动路由、一句话跨角色拆单、点击 ＋ 附带本机文件，或 @同事 接力）',
  ]
  for (const s of samplePhrases) {
    const out = translatePhraseToEn(s)
    assert.ok(!/[\u4e00-\u9fff]/.test(out), `Expected full EN translation for "${s}", got "${out}"`)
  }
  for (const enPhrase of ['Ask Approval', 'High Catches: 2', 'Relay']) {
    assert.equal(translatePhraseToEn(enPhrase), enPhrase)
  }
})
