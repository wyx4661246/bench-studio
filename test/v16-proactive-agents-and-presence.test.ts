import { test } from 'node:test'
import assert from 'node:assert/strict'
import { createServer } from 'node:http'
import { mkdtempSync, rmSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { TeamStore } from '../src/team-store.ts'
import { Supervisor } from '../src/runtime.ts'

test('v0.16 migration 018 proactive_jobs CRUD, studio briefing snapshot, and trigger-now', () => {
  const dir = mkdtempSync(join(tmpdir(), 'harness-v16-'))
  try {
    const store = new TeamStore(join(dir, 'workspace.sqlite'))
    store.companyCommand('companyEmployee', 'emp-noah', {
      id: 'emp-noah',
      name: 'Noah',
      roleId: 'pm',
      concurrency: 1,
      expected: 0,
    })
    const created = store.companyCommand('companyProactiveJob', 'job-1', {
      employeeId: 'emp-noah',
      kind: 'studio_briefing',
      title: '每日工作室简报',
      prompt: '盘点所有卡点项目并给出今日优先级',
      intervalMinutes: 1440,
      runImmediately: false,
    }) as { id: string; nextDue: number }
    assert.ok(created.id)
    assert.ok(created.nextDue > Date.now())

    const overview = store.companyOverview()
    assert.equal(overview.proactiveJobs.length, 1)
    assert.equal(overview.proactiveJobs[0].title, '每日工作室简报')

    store.companyCommand('companyRunProactiveJob', 'run-now', { id: created.id })
    assert.equal(store.listProactiveJobs('emp-noah')[0].next_due, 0)

    const snap = store.buildStudioBriefingSnapshot()
    assert.equal(snap.totalProjects, 0)

    store.companyCommand('companyDeleteProactiveJob', 'del-1', { id: created.id })
    assert.equal(store.listProactiveJobs('emp-noah').length, 0)
    store.close()
  } finally {
    rmSync(dir, { recursive: true, force: true })
  }
})

test('v0.16 Supervisor executes proactive studio_briefing & emits live presence SSE events', async () => {
  const dir = mkdtempSync(join(tmpdir(), 'harness-v16-live-'))
  const srv = createServer((req, res) => {
    const chunks: Buffer[] = []
    req.on('data', c => chunks.push(c))
    req.on('end', () => {
      res.writeHead(200, { 'Content-Type': 'application/json' })
      res.end(JSON.stringify({
        id: 'chatcmpl-v16',
        model: 'mock-pm-model',
        choices: [{
          index: 0,
          finish_reason: 'stop',
          message: {
            role: 'assistant',
            content: '### 今日工作室主动简报\n\n| 项目 | 当前阶段 | 建议动作 |\n| --- | --- | --- |\n| Bench 测试项目 | planning | 优先确认范围 |\n\n建议先确认高优阻塞项。',
          },
        }],
        usage: { total_tokens: 90 },
      }))
    })
  })
  await new Promise<void>(done => srv.listen(0, '127.0.0.1', () => done()))
  const port = (srv.address() as { port: number }).port
  const prevKey = process.env.V16_MOCK_KEY
  process.env.V16_MOCK_KEY = 'mock-key-v16'
  try {
    const store = new TeamStore(join(dir, 'workspace.sqlite'))
    store.companyCommand('companyModelConnection', 'cmd-conn', {
      id: 'conn-v16',
      name: 'MockConn',
      protocol: 'openai',
      baseUrl: `http://127.0.0.1:${port}/v1`,
      credentialEnv: 'V16_MOCK_KEY',
      defaultModel: 'mock-pm-model',
      applyAllRoles: true,
    })
    store.companyCommand('companyEmployee', 'cmd-noah', {
      id: 'emp-noah',
      name: 'Noah',
      roleId: 'pm',
      concurrency: 1,
      expected: 0,
    })
    const created = store.companyCommand('companyProactiveJob', 'cmd-job', {
      employeeId: 'emp-noah',
      kind: 'studio_briefing',
      title: '晨间工作室巡检',
      prompt: '检查全盘卡点并汇报',
      intervalMinutes: 1440,
      runImmediately: true,
    }) as { id: string }

    const sup = new Supervisor(store, dir)
    const seenEvents: string[] = []
    const unsub = sup.subscribe(ev => {
      if (ev.type === 'presence') seenEvents.push(`presence:${ev.employeeId}:${ev.activity ? 'on' : 'off'}`)
      if (ev.type === 'proactive_done') seenEvents.push(`proactive_done:${ev.jobId}:${ev.ok}`)
    })
    try {
      const deadline = Date.now() + 8000
      while (Date.now() < deadline) {
        const j = store.listProactiveJobs('emp-noah')[0]
        if (j?.last_status === 'done') break
        await new Promise(r => setTimeout(r, 80))
      }
      const j = store.listProactiveJobs('emp-noah')[0]
      assert.equal(j.last_status, 'done')
      assert.ok(j.next_due > Date.now(), 'next_due should advance to next interval after completion')
      // Verify employee-initiated proactive bubble landed in studio lobby (employee_id IS NULL)
      const lobby = store.roomMessages(null)
      assert.equal(lobby.length, 1)
      assert.ok(String(lobby[0].body).startsWith('__PROACTIVE__:studio_briefing:晨间工作室巡检'))
      assert.equal(lobby[0].reply_name, 'Noah')
      assert.ok(String(lobby[0].reply_body).includes('今日工作室主动简报'))
      // Verify live presence transitioned on -> off and proactive_done fired
      assert.ok(seenEvents.includes('presence:emp-noah:on'), 'presence should emit active event')
      assert.ok(seenEvents.includes('presence:emp-noah:off'), 'presence should clear after job finishes')
      assert.ok(seenEvents.includes(`proactive_done:${created.id}:true`), 'proactive_done event should fire')
    } finally {
      unsub()
      await sup.close()
      store.close()
    }
  } finally {
    if (prevKey === undefined) delete process.env.V16_MOCK_KEY
    else process.env.V16_MOCK_KEY = prevKey
    srv.close()
    rmSync(dir, { recursive: true, force: true })
  }
})
