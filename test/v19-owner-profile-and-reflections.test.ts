import { test } from 'node:test'
import assert from 'node:assert/strict'
import { createServer } from 'node:http'
import { mkdtempSync, rmSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { TeamStore } from '../src/team-store.ts'
import { Supervisor } from '../src/runtime.ts'

test('v0.19 Owner Profile is shared across all employees, supports 1-click promote from employee memory, and gates suggested reflections until confirmed', () => {
  const dir = mkdtempSync(join(tmpdir(), 'harness-v19-owner-'))
  try {
    const store = new TeamStore(join(dir, 'workspace.sqlite'))
    try {
      store.companyCommand('companyEmployee', 'emp-sora', { id: 'emp-sora', name: 'Sora', roleId: 'design', concurrency: 1, expected: 0 })
      store.companyCommand('companyEmployee', 'emp-ethan', { id: 'emp-ethan', name: 'Ethan', roleId: 'engineering', concurrency: 1, expected: 0 })
      store.companyCommand('companyEmployee', 'emp-maya', { id: 'emp-maya', name: 'Maya', roleId: 'product', concurrency: 1, expected: 0 })

      // 1. Save a personal memory on Sora and promote it to Owner Profile
      const soraMem = store.companyCommand('companyEmployeeMemory', 'mem-sora-1', {
        employeeId: 'emp-sora',
        kind: 'style',
        title: '坚决拒绝廉价紫粉 AI 渐变',
        body: '所有页面严禁使用紫粉渐变按钮与无意义霓虹发光，主色必须服务清晰层次。',
        pinned: true,
      }) as { id: string }

      const promoted = store.companyCommand('companyPromoteMemoryToOwner', 'promote-1', { id: soraMem.id }) as { id: string; category: string; source: string }
      assert.ok(promoted.id)
      assert.equal(promoted.category, 'aesthetic')
      assert.ok(promoted.source.includes('Sora'))

      // 2. Manual Owner Preference
      const engPref = store.companyCommand('companyOwnerPreference', 'owner-pref-1', {
        category: 'engineering',
        title: '接口报错必须带可操作文案',
        body: '禁止只返回 500 或笼统失败，必须返回明确原因与下一步建议。',
        pinned: true,
      }) as { id: string }
      assert.ok(engPref.id)

      // 3. Verify BOTH preferences are universally injected into Ethan (a different employee!)
      const ethanPrompt = store.renderEmployeePersonaPrompt('emp-ethan')
      assert.ok(ethanPrompt.includes('老板全局偏好（Owner Profile'))
      assert.ok(ethanPrompt.includes('坚决拒绝廉价紫粉 AI 渐变'))
      assert.ok(ethanPrompt.includes('接口报错必须带可操作文案'))

      // 4. Trigger implicit post-event reflection via high-severity proposal review on a project with Maya
      const overview = store.companyOverview()
      const prodRole = overview.roles.find(r => r.id === 'product')!
      const issued = store.issueProject('issue-v19', {
        projectId: 'proj-v19',
        name: 'v19 隐式自省测试项目',
        rootDirectory: dir,
        goal: '验证评审高危发现自动沉淀待确认自省教训',
        employees: [{ id: 'emp-maya', revision: 1, roleVersion: prodRole.version }],
      }) as { issueId: string }

      store.saveStageReview('proj-v19', issued.issueId, {
        stageId: '01-prd',
        targetKind: 'proposal',
        targetId: 'prop-1',
        reviewerRole: 'qa',
        reviewerName: 'Claire',
        verdict: 'changes_requested',
        summary: '并发抢票锁座超卖边界缺失',
        findings: [{
          severity: 'high',
          title: '未定义锁座超时释放的幂等回滚策略',
          detail: '15 分钟支付超时释放座位时，若支付回调晚到必须触发自动退款并明确状态机流转。',
        }],
      })

      const mayaMems = store.listEmployeeMemories('emp-maya')
      const suggested = mayaMems.find(m => m.status === 'suggested' && m.title.includes('未定义锁座超时释放的幂等回滚策略'))
      assert.ok(suggested, 'high-severity review finding should auto-distill a suggested lesson for Maya')

      // Unconfirmed suggested memory must NOT be injected into Maya's active prompt yet
      const mayaPromptBefore = store.renderEmployeePersonaPrompt('emp-maya')
      assert.equal(mayaPromptBefore.includes('未定义锁座超时释放的幂等回滚策略'), false)
      // But Owner Profile IS injected into Maya
      assert.ok(mayaPromptBefore.includes('坚决拒绝廉价紫粉 AI 渐变'))

      // Confirming the suggested reflection activates it immediately
      store.companyCommand('companyConfirmEmployeeMemory', 'confirm-1', { id: suggested.id })
      const mayaPromptAfter = store.renderEmployeePersonaPrompt('emp-maya')
      assert.ok(mayaPromptAfter.includes('未定义锁座超时释放的幂等回滚策略'))

      // Deleting an owner preference removes it from overview
      store.companyCommand('companyDeleteOwnerPreference', 'del-owner-1', { id: engPref.id })
      assert.equal(store.listOwnerPreferences().some(p => p.id === engPref.id), false)
    } finally {
      store.close()
    }
  } finally {
    rmSync(dir, { recursive: true, force: true })
  }
})

test('v0.19 DM reply with scope=owner memories block writes directly to Owner Profile and notifies boss', async () => {
  const dir = mkdtempSync(join(tmpdir(), 'harness-v19-dm-'))
  const srv = createServer((req, res) => {
    const chunks: Buffer[] = []
    req.on('data', c => chunks.push(c))
    req.on('end', () => {
      const content = '收到老板！以后所有团队成员汇报都会严格先给结论、控制在 3 条要点内。\n\n```memories\n[{"scope":"owner","category":"communication","title":"汇报一律结论先行不超过3点","body":"无论私聊还是群聊，先用一句话给结论，再用最多3条结构化要点展开。"}]\n```'
      res.writeHead(200, { 'Content-Type': 'application/json' })
      res.end(JSON.stringify({
        id: 'chatcmpl-v19-dm',
        model: 'mock-maya',
        choices: [{ index: 0, finish_reason: 'stop', message: { role: 'assistant', content } }],
        usage: { total_tokens: 120 },
      }))
    })
  })
  await new Promise<void>(done => srv.listen(0, '127.0.0.1', () => done()))
  const port = (srv.address() as { port: number }).port
  const prevKey = process.env.V19_MOCK_KEY
  process.env.V19_MOCK_KEY = 'mock-key-v19'
  try {
    const store = new TeamStore(join(dir, 'workspace.sqlite'))
    store.companyCommand('companyModelConnection', 'conn', {
      id: 'conn-v19', name: 'Mock', protocol: 'openai',
      baseUrl: `http://127.0.0.1:${port}/v1`, credentialEnv: 'V19_MOCK_KEY',
      defaultModel: 'mock-maya', applyAllRoles: true,
    })
    store.companyCommand('companyEmployee', 'emp-m', { id: 'emp-maya', name: 'Maya', roleId: 'product', concurrency: 1, expected: 0 })
    store.companyCommand('companyEmployee', 'emp-e', { id: 'emp-ethan', name: 'Ethan', roleId: 'engineering', concurrency: 1, expected: 0 })

    store.companyCommand('companyMessage', 'dm-owner-1', {
      employeeId: 'emp-maya',
      body: '以后你们所有人给我汇报都要结论先行，不要超过3点。',
    })

    const sup = new Supervisor(store, dir)
    try {
      const deadline = Date.now() + 8000
      while (Date.now() < deadline) {
        const msgs = store.roomMessages('emp-maya')
        if (msgs[0]?.reply_state === 'done') break
        await new Promise(r => setTimeout(r, 80))
      }
      const msgs = store.roomMessages('emp-maya')
      assert.equal(msgs[0].reply_state, 'done')
      assert.equal(String(msgs[0].reply_body).includes('```memories'), false)
      assert.ok(String(msgs[0].reply_body).includes('👑 已写入老板全局偏好（全员同步生效）'))

      const prefs = store.listOwnerPreferences()
      assert.ok(prefs.some(p => p.title === '汇报一律结论先行不超过3点' && p.category === 'communication'))
      assert.ok(store.renderEmployeePersonaPrompt('emp-ethan').includes('汇报一律结论先行不超过3点'))
    } finally {
      await sup.close()
      store.close()
    }
  } finally {
    if (prevKey === undefined) delete process.env.V19_MOCK_KEY
    else process.env.V19_MOCK_KEY = prevKey
    srv.close()
    rmSync(dir, { recursive: true, force: true })
  }
})
