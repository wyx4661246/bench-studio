import assert from 'node:assert/strict'
import { execFileSync } from 'node:child_process'
import { mkdtempSync, mkdirSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import test from 'node:test'
import { isSteerOrCorrectionMessage, planGroupMessageRouting } from '../src/company-store.ts'
import type { RoleCandidate } from '../src/company-store.ts'
import { TeamStore } from '../src/team-store.ts'

const TEAM: RoleCandidate[] = [
  { id: 'm-pm', employeeId: 'e-pm', name: 'Noah', roleId: 'pm', ready: true },
  { id: 'm-prod', employeeId: 'e-prod', name: 'Maya', roleId: 'product', ready: true },
  { id: 'm-dev', employeeId: 'e-dev', name: 'Ethan', roleId: 'engineering', ready: true },
  { id: 'm-qa', employeeId: 'e-qa', name: 'Claire', roleId: 'qa', ready: true },
  { id: 'm-ui', employeeId: 'e-ui', name: 'Sora', roleId: 'design', ready: true },
]

test('v38: 4-layer group chat router handles domain intent, compound multi-question split, multi-@ fan-out, and thread affinity', () => {
  // 1) Unmentioned technical question routes to Ethan (engineering), NOT Noah (pm)!
  const rTech = planGroupMessageRouting('为什么 S1 接口报 403，SQLite 表结构索引怎么建的？', TEAM)
  assert.equal(rTech.primary?.name, 'Ethan')
  assert.equal(rTech.subTasks.length, 0)

  // 2) Unmentioned UI question routes to Sora (design)
  const rUi = planGroupMessageRouting('坐席工作台原型左栏太宽了，主按钮配色色号是多少？', TEAM)
  assert.equal(rUi.primary?.name, 'Sora')

  // 3) Compound cross-role multi-question splits into Sora (primary) + Ethan (pooled subTask)!
  const rCompound = planGroupMessageRouting('退款确认弹窗交互怎么防误触？另外后端防重复扣款的 SQLite 幂等表结构怎么设计的？', TEAM)
  assert.equal(rCompound.primary?.name, 'Sora')
  assert.equal(rCompound.subTasks.length, 1)
  assert.equal(rCompound.subTasks[0].target.name, 'Ethan')
  assert.match(rCompound.subTasks[0].subQuestion, /SQLite|幂等/)

  // 4) Multi-@ mention (@Maya @Claire) routes primary to Maya and enqueues Claire into subTasks
  const rMultiAt = planGroupMessageRouting('@Maya @Claire 你们核对下低置信拒答阈值', TEAM)
  assert.equal(rMultiAt.primary?.name, 'Maya')
  assert.equal(rMultiAt.subTasks.length, 1)
  assert.equal(rMultiAt.subTasks[0].target.name, 'Claire')

  // 5) Thread Affinity: neutral follow-up without domain keywords routes to lastSpeakerId (Claire)
  const rFollow = planGroupMessageRouting('第 2 条具体怎么复现？', TEAM, { lastSpeakerId: 'm-qa' })
  assert.equal(rFollow.primary?.name, 'Claire')
  assert.match(rFollow.routeReason, /追问粘性/)

  // 6) Steer / correction detection
  assert.equal(isSteerOrCorrectionMessage('不对，还是改成 SQLite 单机版'), true)
  assert.equal(isSteerOrCorrectionMessage('@Ethan 停一下，先别拆微服务'), true)
  assert.equal(isSteerOrCorrectionMessage('继续'), false)
})

test('v38: mid-flight Abort & Steer preempts same-agent reply, allows parallel different-agent reply, and pools multi-tasks per role', () => {
  const root = mkdtempSync(join(tmpdir(), 'bench-v38-pool-'))
  const repoDir = join(root, 'repo')
  mkdirSync(repoDir, { recursive: true })
  execFileSync('git', ['init', '--initial-branch=main'], { cwd: repoDir })
  execFileSync('git', ['config', 'user.email', 'test@bench.local'], { cwd: repoDir })
  execFileSync('git', ['config', 'user.name', 'Bench Test'], { cwd: repoDir })
  writeFileSync(join(repoDir, 'README.md'), '# init\n')
  execFileSync('git', ['add', '.'], { cwd: repoDir })
  execFileSync('git', ['commit', '-m', 'init'], { cwd: repoDir })

  const store = new TeamStore(join(root, 'workspace.sqlite'))
  try {
    store.companyCommand('companyModelConnection', 'c-conn', {
      id: 'local-c',
      name: 'Pool Test Conn',
      protocol: 'ollama',
      baseUrl: 'http://127.0.0.1:11434',
      credentialEnv: '',
      defaultModel: 'qwen2.5-coder:14b',
      thinking: false,
      applyAllRoles: true,
    })

    store.companyCommand('companyEmployee', 'e1', { id: 'emp-dev', name: 'Ethan', roleId: 'engineering', concurrency: 1, expected: 0 })
    store.companyCommand('companyEmployee', 'e2', { id: 'emp-ui', name: 'Sora', roleId: 'design', concurrency: 1, expected: 0 })
    store.companyCommand('companyEmployee', 'e3', { id: 'emp-pm', name: 'Noah', roleId: 'pm', concurrency: 1, expected: 0 })
    const ov = store.companyOverview()
    const rv = (r: string) => Number((ov.roles as { id: string; version: number }[]).find(x => x.id === r)!.version)

    const issued = store.issueProject('iss-v38', {
      projectId: 'p-v38',
      name: 'Task Pool Project',
      goal: '验证角色任务池与插话调度',
      rootDirectory: repoDir,
      employees: [
        { id: 'emp-dev', revision: 1, roleVersion: rv('engineering') },
        { id: 'emp-ui', revision: 1, roleVersion: rv('design') },
        { id: 'emp-pm', revision: 1, roleVersion: rv('pm') },
      ],
    })
    store.bindRepository({ commandId: 'bind-repo', projectId: 'p-v38', expectedRevision: 0, repoId: 'app', directory: repoDir, baselineBranch: 'main' })

    // 1) Post technical question -> routes to Ethan and starts running
    store.dispatch('p-v38', 'post', 'msg-1', { body: '后端数据库按 MySQL 分库分表怎么设计？' })
    const claimed1 = store.claimReply()!
    assert.equal(claimed1.driver.name, 'Ethan')

    // 2) While Ethan is STILL running, ask Sora a UI question -> Sora claims & runs IN PARALLEL without room block!
    store.dispatch('p-v38', 'post', 'msg-2', { body: '弹窗布局圆角和主按钮配色色号怎么定？' })
    const claimedSora = store.claimReply()!
    assert.equal(claimedSora.driver.name, 'Sora')

    // 3) Mid-flight steer/correction to Ethan while Ethan's msg-1 is STILL running -> preempts msg-1 & merges at P0!
    store.dispatch('p-v38', 'post', 'msg-3', { body: '@Ethan 不对，别搞分库分表，改成 SQLite 单机版！' })
    const preempted = store.consumePreemptedReplies()
    assert.deepEqual(preempted, [claimed1.id])

    const claimedSteer = store.claimReply()!
    assert.equal(claimedSteer.driver.name, 'Ethan')
    assert.match(claimedSteer.question, /前一条刚被插话打断的原问题/)
    assert.match(claimedSteer.question, /SQLite 单机版/)
    store.settleReply(claimedSora.id, 'done', '主色采用 #2563EB，圆角 10px')
    store.settleReply(claimedSteer.id, 'done', '已按最新指令改为 SQLite WAL 单机架构')

    // 4) Batch-assign 3 tasks at once to Ethan (concurrency = 1) -> enters task pool without error, supports P0 boost & cancel!
    const batch = store.dispatch('p-v38', 'enqueueRoleTask', 'batch-1', {
      memberId: 'Ethan',
      priority: 2,
      tasks: [
        '任务A：检查网关鉴权中间件',
        '任务B：检查慢查询日志',
        '任务C：紧急排查支付幂等锁冲突',
      ],
    }) as { queuedCount: number; poolIds: string[]; assigneeName: string }
    assert.equal(batch.queuedCount, 3)
    assert.equal(batch.assigneeName, 'Ethan')

    // Boost Task C to P0 and cancel Task B
    store.dispatch('p-v38', 'prioritizePoolTask', 'prio-c', { id: batch.poolIds[2], priority: 0 })
    store.dispatch('p-v38', 'cancelPoolTask', 'cancel-b', { id: batch.poolIds[1] })

    // Next claimed handoff for Ethan MUST be Task C (boosted to P0!), and while Task C is running, Ethan's 2nd task waits!
    const ho1 = store.claimTeamHandoff()!
    assert.match(ho1.prompt, /任务C/)
    assert.equal(store.claimTeamHandoff(), null) // Ethan already has 1 active running handoff!
    store.finishTeamHandoff(ho1.id, { ok: true, detail: '任务C已完成' })

    // Now Ethan automatically claims Task A (since Task B was cancelled)!
    const ho2 = store.claimTeamHandoff()!
    assert.match(ho2.prompt, /任务A/)
    store.finishTeamHandoff(ho2.id, { ok: true, detail: '任务A已完成' })
    assert.equal(store.claimTeamHandoff(), null)

    // 5) Schedule 2 heavy work_runs onto Ethan (concurrency = 1, same repo 'app') -> queues cleanly & serializes execution!
    const bd = store.board('p-v38')
    const actualBranch = bd.repos[0].baselineBranch
    const baseCommit = bd.repos[0].baselineCommit
    assert.ok(actualBranch)
    store.dispatch('p-v38', 'command', 'cmd-v', { repoId: 'app', id: 'verify', executable: process.execPath, args: ['-e', 'process.exit(0)'] })
    const spec = store.dispatch('p-v38', 'spec', 'sp-1', {
      issueId: issued.issueId,
      description: '测试单角色多工程任务排队',
      rules: [{ repoId: 'app', baseline: baseCommit, paths: ['src'], anchors: [], checks: [{ repoId: 'app', id: 'verify', version: 1 }] }],
      scenarios: [],
      features: [],
    }) as { id: string; digest: string }
    store.dispatch('p-v38', 'decideSpec', 'dec-1', { id: spec.id, digest: spec.digest, approve: true })
    const ethanMemberId = String((bd.members as { id: string; name: string }[]).find(m => m.name === 'Ethan')!.id)
    store.dispatch('p-v38', 'member', 'grant-ethan', { id: ethanMemberId, name: 'Ethan', roleId: (bd.members as { role_id: string; name: string }[]).find(m => m.name === 'Ethan')!.role_id, roleVersion: 1, grants: { app: 'write' }, concurrency: 1 })

    const t1 = store.dispatch('p-v38', 'task', 'tk-1', { issueId: issued.issueId, repoId: 'app', title: '切片任务1', memberId: ethanMemberId }) as { id: string }
    const t2 = store.dispatch('p-v38', 'task', 'tk-2', { issueId: issued.issueId, repoId: 'app', title: '切片任务2', memberId: ethanMemberId }) as { id: string }
    const r1 = store.dispatch('p-v38', 'run', 'rn-1', { taskId: t1.id }) as { id: string }
    const r2 = store.dispatch('p-v38', 'run', 'rn-2', { taskId: t2.id }) as { id: string } // Does NOT throw capacity error!

    assert.equal(store.claimPreparation(r1.id), true)
    assert.equal(store.claimPreparation(r2.id), false) // Blocked by same-repo write lock & Ethan's concurrency=1!
    store.finishRun(store.run('p-v38', r1.id), { status: 'accepted', detail: 'done r1' })
    assert.equal(store.claimPreparation(r2.id), true) // Freed immediately after r1 finishes!
  } finally {
    store.close()
    rmSync(root, { recursive: true, force: true })
  }
})
