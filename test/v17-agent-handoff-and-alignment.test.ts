import { test } from 'node:test'
import assert from 'node:assert/strict'
import { createServer } from 'node:http'
import { execFileSync } from 'node:child_process'
import { mkdtempSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { TeamStore } from '../src/team-store.ts'
import { Supervisor } from '../src/runtime.ts'

test('v0.17 alignReviews triggers visible Maya -> @Claire/@Sora alignment + bounded Beat-2 reviewer sign-off', async () => {
  const dir = mkdtempSync(join(tmpdir(), 'harness-v17-align-'))
  const repoDir = join(dir, 'repo')
  let callIdx = 0
  const srv = createServer((req, res) => {
    const chunks: Buffer[] = []
    req.on('data', c => chunks.push(c))
    req.on('end', () => {
      callIdx++
      const body = Buffer.concat(chunks).toString('utf8')
      const isMayaAlign = body.includes('面对面对齐评审结论') || body.includes('评审同事直接对齐方案')
      const content = isMayaAlign
        ? '@Claire @Sora 收到两位高优意见！v2 我直接采纳：1) F-06 锁座与创建 CREATED 订单合并进同一事务；2) 选座页增加「确认锁座」二次确认弹层。请老板确认一个范围问题：后台网格批量生成器放 V1 还是 V2？'
        : '@Maya 确认对齐！单事务建单 + 409 冲突保护落进 v2 就没有资金/超卖硬伤了，v2 我重点复核 15 分钟超时释放与幂等重放。'
      res.writeHead(200, { 'Content-Type': 'application/json' })
      res.end(JSON.stringify({
        id: `chatcmpl-v17-${callIdx}`,
        model: 'mock-v17',
        choices: [{ index: 0, finish_reason: 'stop', message: { role: 'assistant', content } }],
        usage: { total_tokens: 110 },
      }))
    })
  })
  await new Promise<void>(done => srv.listen(0, '127.0.0.1', () => done()))
  const port = (srv.address() as { port: number }).port
  const prevKey = process.env.V17_MOCK_KEY
  process.env.V17_MOCK_KEY = 'mock-key-v17'
  try {
    execFileSync('git', ['init', '-b', 'main', repoDir])
    writeFileSync(join(repoDir, 'README.md'), '# demo\n')
    execFileSync('git', ['-C', repoDir, '-c', 'user.name=Test', '-c', 'user.email=t@local', 'add', '.'])
    execFileSync('git', ['-C', repoDir, '-c', 'user.name=Test', '-c', 'user.email=t@local', 'commit', '-m', 'init'])

    const store = new TeamStore(join(dir, 'workspace.sqlite'))
    store.companyCommand('companyModelConnection', 'conn', {
      id: 'conn-v17', name: 'Mock', protocol: 'openai',
      baseUrl: `http://127.0.0.1:${port}/v1`, credentialEnv: 'V17_MOCK_KEY',
      defaultModel: 'mock-v17', applyAllRoles: true,
    })
    store.companyCommand('companyEmployee', 'emp-m', { id: 'emp-maya', name: 'Maya', roleId: 'product', concurrency: 2, expected: 0 })
    store.companyCommand('companyEmployee', 'emp-c', { id: 'emp-claire', name: 'Claire', roleId: 'qa', concurrency: 2, expected: 0 })
    store.companyCommand('companyEmployee', 'emp-s', { id: 'emp-sora', name: 'Sora', roleId: 'design', concurrency: 2, expected: 0 })
    const overview = store.companyOverview()
    const rv = (rId: string) => overview.roles.find(r => r.id === rId)!.version
    const issued = store.issueProject('issue-1', {
      projectId: 'proj-v17',
      name: 'v17 群聊接力测试',
      rootDirectory: repoDir,
      autoInitRepo: true,
      goal: '测试 Maya 与 Claire / Sora 的群聊对齐接力',
      employees: [
        { id: 'emp-maya', revision: 1, roleVersion: rv('product') },
        { id: 'emp-claire', revision: 1, roleVersion: rv('qa') },
        { id: 'emp-sora', revision: 1, roleVersion: rv('design') },
      ],
    }) as { issueId: string }
    const repo = store.listRepositories('proj-v17')[0]
    store.dispatch('proj-v17', 'command', 'cmd-test', { repoId: repo.repoId, id: 'check', executable: '/usr/bin/true', args: [], directory: '.', timeout: 5000 })
    const prop = store.dispatch('proj-v17', 'spec', 'spec-1', {
      issueId: issued.issueId,
      description: '初版方案',
      scenarios: [],
      rules: [{ repoId: repo.repoId, paths: ['src'], anchors: [], checks: [{ id: 'check', version: 1 }] }],
    }) as { id: string }

    store.saveStageReview('proj-v17', issued.issueId, {
      stageId: '01-prd', targetKind: 'proposal', targetId: prop.id,
      reviewerRole: 'qa', reviewerName: 'Claire', verdict: 'changes_requested',
      summary: '锁座建单断链', findings: [{ severity: 'high', title: 'F-06 锁座未建单', detail: '需同事务建单' }],
    })
    store.saveStageReview('proj-v17', issued.issueId, {
      stageId: '01-prd', targetKind: 'proposal', targetId: prop.id,
      reviewerRole: 'design', reviewerName: 'Sora', verdict: 'changes_requested',
      summary: '缺确认弹层', findings: [{ severity: 'medium', title: '缺二次确认', detail: '防误触' }],
    })

    const queued = store.dispatch('proj-v17', 'alignReviews', 'align-1', { id: prop.id, autoRevise: false }) as { handoffId: string; toMemberName: string }
    assert.equal(queued.toMemberName, 'Maya')

    const sup = new Supervisor(store, dir)
    try {
      const deadline = Date.now() + 8000
      while (Date.now() < deadline) {
        const msgs = store.board('proj-v17').messages
        const hasMayaAlign = msgs.some(m => String(m.body).startsWith('__AGENT__:align:'))
        const hasClaireSignoff = msgs.some(m => String(m.body).startsWith('__AGENT__:handoff:接力回应 @Maya'))
        if (hasMayaAlign && hasClaireSignoff) break
        await new Promise(r => setTimeout(r, 80))
      }
      const msgs = store.board('proj-v17').messages
      const mayaMsg = msgs.find(m => String(m.body).startsWith('__AGENT__:align:'))
      const claireMsg = msgs.find(m => String(m.body).startsWith('__AGENT__:handoff:接力回应 @Maya'))
      assert.ok(mayaMsg, 'Maya should post visible __AGENT__:align message in group chat')
      assert.ok(String(mayaMsg.body).includes('@Claire @Sora'))
      assert.ok(claireMsg, 'Lead reviewer Claire should post bounded Beat-2 sign-off in group chat')
      assert.ok(String(claireMsg.body).includes('@Maya'))
      assert.equal(callIdx, 2, 'Alignment + Beat-2 signoff must stay strictly bounded to 2 calls (no infinite loop)')
    } finally {
      await sup.close()
      store.close()
    }
  } finally {
    if (prevKey === undefined) delete process.env.V17_MOCK_KEY
    else process.env.V17_MOCK_KEY = prevKey
    srv.close()
    rmSync(dir, { recursive: true, force: true })
  }
})

test('v0.17 group chat ```handoff``` block cleanly hands off from Claire to Maya with depth=1 cap', async () => {
  const dir = mkdtempSync(join(tmpdir(), 'harness-v17-chat-'))
  let turn = 0
  const srv = createServer((req, res) => {
    const chunks: Buffer[] = []
    req.on('data', c => chunks.push(c))
    req.on('end', () => {
      turn++
      const content = turn === 1
        ? '并发锁座必须走单事务条件更新。\n\n```handoff\n{"to":"Maya","message":"@Maya 请把单事务锁座与建单写进 F-06 验收条款"}\n```'
        : '@Claire 收到，已记入 F-06 修订清单，下一版 PRD 会把单事务建单与 409 错误码补齐。'
      res.writeHead(200, { 'Content-Type': 'application/json' })
      res.end(JSON.stringify({
        id: `chatcmpl-h-${turn}`,
        model: 'mock-v17',
        choices: [{ index: 0, finish_reason: 'stop', message: { role: 'assistant', content } }],
        usage: { total_tokens: 95 },
      }))
    })
  })
  await new Promise<void>(done => srv.listen(0, '127.0.0.1', () => done()))
  const port = (srv.address() as { port: number }).port
  const prevKey = process.env.V17_MOCK_KEY2
  process.env.V17_MOCK_KEY2 = 'mock-key-v17-2'
  try {
    const store = new TeamStore(join(dir, 'workspace.sqlite'))
    store.companyCommand('companyModelConnection', 'conn', {
      id: 'conn-v17-2', name: 'Mock', protocol: 'openai',
      baseUrl: `http://127.0.0.1:${port}/v1`, credentialEnv: 'V17_MOCK_KEY2',
      defaultModel: 'mock-v17', applyAllRoles: true,
    })
    store.companyCommand('companyEmployee', 'emp-m', { id: 'emp-maya', name: 'Maya', roleId: 'product', concurrency: 2, expected: 0 })
    store.companyCommand('companyEmployee', 'emp-c', { id: 'emp-claire', name: 'Claire', roleId: 'qa', concurrency: 2, expected: 0 })
    const overview = store.companyOverview()
    const rv = (rId: string) => overview.roles.find(r => r.id === rId)!.version
    store.issueProject('issue-1', {
      projectId: 'proj-v17-chat',
      name: 'v17 群聊转交测试',
      rootDirectory: dir,
      goal: '测试群聊内同事转交',
      employees: [
        { id: 'emp-maya', revision: 1, roleVersion: rv('product') },
        { id: 'emp-claire', revision: 1, roleVersion: rv('qa') },
      ],
    })
    store.dispatch('proj-v17-chat', 'post', 'msg-1', { kind: 'note', body: '@Claire 看看并发锁座风险，需要改方案直接转给 @Maya' })

    const sup = new Supervisor(store, dir)
    try {
      const deadline = Date.now() + 8000
      while (Date.now() < deadline) {
        const msgs = store.board('proj-v17-chat').messages
        if (msgs.some(m => String(m.body).startsWith('__AGENT__:handoff:接力回应 @Claire'))) break
        await new Promise(r => setTimeout(r, 80))
      }
      const msgs = store.board('proj-v17-chat').messages
      const userMsg = msgs.find(m => String(m.body).includes('@Claire'))!
      assert.equal(userMsg.reply_name, 'Claire')
      assert.ok(String(userMsg.reply_body).includes('↪ 已转交 @Maya 接力处理'))
      assert.equal(String(userMsg.reply_body).includes('```handoff'), false)
      const mayaHandoff = msgs.find(m => String(m.body).startsWith('__AGENT__:handoff:接力回应 @Claire'))
      assert.ok(mayaHandoff, 'Maya should reply in-thread via handoff')
      assert.ok(String(mayaHandoff.body).includes('F-06'))
    } finally {
      await sup.close()
      store.close()
    }
  } finally {
    if (prevKey === undefined) delete process.env.V17_MOCK_KEY2
    else process.env.V17_MOCK_KEY2 = prevKey
    srv.close()
    rmSync(dir, { recursive: true, force: true })
  }
})
