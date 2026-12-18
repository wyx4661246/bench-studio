import test from 'node:test'
import assert from 'node:assert/strict'
import { mkdtempSync, mkdirSync, rmSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { TeamStore } from '../src/team-store.ts'

test('v0.33 launchBuildPipeline bridges approved Step 2/3 plan into M1(design)->M2(locked qa_contract)->M3(build) long-horizon tasks', () => {
  const dir = mkdtempSync(join(tmpdir(), 'bench-v33-'))
  const repoDir = join(dir, 'repo')
  mkdirSync(repoDir, { recursive: true })
  const store = new TeamStore(join(dir, 'workspace.sqlite'))
  try {
    store.companyCommand('companyModelConnection', 'conn-v33', {
      id: 'conn-test', name: 'Test', protocol: 'openai', baseUrl: 'http://127.0.0.1:9999/v1',
      credentialEnv: '', defaultModel: 'test', thinking: false, applyAllRoles: true,
    })
    store.companyCommand('companyEmployee', 'emp-p', { id: 'emp-maya', roleId: 'product', expected: 0, name: 'Maya', concurrency: 1 })
    store.companyCommand('companyEmployee', 'emp-e', { id: 'emp-ethan', roleId: 'engineering', expected: 0, name: 'Ethan', concurrency: 2 })
    store.companyCommand('companyEmployee', 'emp-q', { id: 'emp-claire', roleId: 'qa', expected: 0, name: 'Claire', concurrency: 2 })
    const ov = store.companyOverview()
    const issued = store.issueProject('iss-v33', {
      projectId: 'proj-lh',
      name: '工单协同台',
      rootDirectory: repoDir,
      employees: ov.employees.map(e => ({
        id: String(e.id), revision: Number(e.revision), roleVersion: Number(ov.roles.find(r => r.id === e.role_id)?.version ?? 1),
      })),
      goal: '构建多角色工单流转与幂等确认系统',
      autoInitRepo: true,
      autoPipeline: false,
    })

    const bd0 = store.board('proj-lh')
    const baseCommit = bd0.repos[0].baselineCommit
    const prop = store.dispatch('proj-lh', 'spec', 'cmd-spec-1', {
      issueId: issued.issueId,
      description: '工单协同台 PRD',
      rules: [{ repoId: 'app', baseline: baseCommit, paths: ['src/tickets'], anchors: [], checks: [{ repoId: 'app', id: 'verify', version: 1 }] }],
      scenarios: [],
      features: [
        { id: 'F-01', title: '创建工单与健康检查', acceptance: 'POST /api/tickets 持久化并返回 201' },
        { id: 'F-02', title: '幂等状态流转', acceptance: '相同 idempotency_key 重复提交不产生重复流水' },
      ],
    }) as { id: string; digest: string }

    // Simulate Step 2 approvePlanOnly (decideSpec approve=true without starting tasks yet)
    store.dispatch('proj-lh', 'decideSpec', 'cmd-approve-plan', {
      id: prop.id,
      digest: prop.digest,
      approve: true,
    })

    assert.equal(store.board('proj-lh').tasks.length, 0)

    // Now launch long-horizon build pipeline after Step 3 architecture design
    const res = store.dispatch('proj-lh', 'launchBuildPipeline', 'cmd-launch-lh', {
      gateMode: 'fast',
    }) as unknown as { createdTasks: string[]; scheduledRuns: string[]; stage: string }

    assert.equal(res.stage, 'building')
    assert.equal(res.createdTasks.length, 3)
    assert.equal(res.scheduledRuns.length, 1, 'Only M1 should queue initially; M2 and M3 wait on sequential dependencies')

    const bd1 = store.board('proj-lh')
    assert.equal(bd1.tasks.length, 3)
    assert.deepEqual(bd1.tasks.map(t => t.stage_kind), ['design', 'qa_contract', 'build'])
    assert.ok(bd1.commands.some(c => c.id === 'verify' && Number(c.version) === 2), 'Upgraded verify v2 runner registered')

    // Simulate failed first run and verify restart=true fences old run via generation+1 without FK violation
    ;(store as unknown as { db: { prepare: (sql: string) => { run: () => void } } }).db.prepare("UPDATE work_runs SET status='failed', detail='mock fail'").run()
    const restarted = store.dispatch('proj-lh', 'launchBuildPipeline', 'cmd-restart-lh', {
      gateMode: 'fast',
      restart: true,
    }) as unknown as { scheduledRuns: string[] }
    assert.equal(restarted.scheduledRuns.length, 1, 'Restart cleanly queues new M1 generation')
  } finally {
    store.close()
    rmSync(dir, { recursive: true, force: true })
  }
})
