import assert from 'node:assert/strict'
import { mkdirSync, mkdtempSync, rmSync, symlinkSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { test, type TestContext } from 'node:test'
import { ProjectStore } from '../src/project-store.ts'

const v1 = '1'.repeat(64)
const v2 = '2'.repeat(64)
const commit = 'a'.repeat(40)

function testProject(t: TestContext) {
  const directory = mkdtempSync(join(tmpdir(), 'harness-project-test-'))
  let current = new ProjectStore(join(directory, 'project.sqlite'))
  t.after(() => {
    current.close()
    rmSync(directory, { recursive: true, force: true })
  })
  function workspace(name: string) {
    const path = join(directory, name)
    mkdirSync(path, { recursive: true })
    return path
  }
  return {
    directory, workspace,
    get store() { return current },
    reopen() {
      current.close()
      current = new ProjectStore(join(directory, 'project.sqlite'))
      return current
    },
  }
}

function setupIssue(store: ProjectStore, issue: string, task: string, repo: string) {
  store.registerIssue(issue, v1)
  store.registerTask(task, issue, repo)
}

function outcome(store: ProjectStore, runId: string, repoId: string, sourceEventId: string) {
  return store.submitHandoff({ runId, sourceEventId, repoId, commitSha: commit, digest: v1 })
}

const approve = (store: ProjectStore, commandId = 'approve-c07', impactedTaskIds = ['c07-api']) =>
  store.approveSpec({ commandId, issueId: 'C-07', expectedRevision: 1, revision: 2, digest: v2, impactedTaskIds })

test('C-07 v2 atomically fences old submissions and leaves R-12 and R-13 usable after reopen', t => {
  const project = testProject(t)
  const initial = project.store
  setupIssue(initial, 'C-07', 'c07-api', 'orders')
  setupIssue(initial, 'R-12', 'r12-web', 'web')
  setupIssue(initial, 'R-13', 'r13-ops', 'ops')
  for (const taskId of ['c07-api', 'r12-web', 'r13-ops']) {
    initial.claimRun({ taskId, runId: taskId, workspace: project.workspace(taskId), expectedRevision: 1, expectedGeneration: 1 })
  }
  assert.equal(outcome(initial, 'c07-api', 'orders', 'early').status, 'pending_gate')
  assert.throws(() => approve(initial, 'cross-issue', ['c07-api', 'r12-web']), /outside/)
  assert.equal(initial.handoffStatus('c07-api', 'early'), 'pending_gate')
  assert.deepEqual(initial.pendingStops(), [])
  const receipt = approve(initial)
  assert.deepEqual(approve(initial, 'approve-c07', ['c07-api', 'c07-api']), receipt)
  assert.throws(() => approve(initial, 'stale-approval'), /stale/)

  const store = project.reopen()
  assert.equal(store.handoffStatus('c07-api', 'early'), 'superseded')
  assert.equal(outcome(store, 'c07-api', 'orders', 'late').status, 'superseded')
  assert.equal(outcome(store, 'c07-api', 'orders', 'late').status, 'superseded')
  assert.throws(() => outcome(store, 'c07-api', 'ops', 'late'), /payload conflict/)
  assert.equal(outcome(store, 'r12-web', 'web', 'ready').status, 'pending_gate')
  assert.equal(outcome(store, 'r13-ops', 'ops', 'ready').status, 'pending_gate')
  assert.deepEqual(store.pendingStops(), ['c07-api'])

  const nextRun = { taskId: 'c07-api', runId: 'c07-v2', workspace: project.workspace('c07-v2'), expectedRevision: 2, expectedGeneration: 2 }
  assert.throws(() => store.claimRun(nextRun), /UNIQUE constraint/)
  assert.equal(store.recordRunExit('c07-api', false).state, 'stopped')
  assert.deepEqual(store.pendingStops(), [])
  store.claimRun(nextRun)
  assert.equal(outcome(store, 'c07-v2', 'orders', 'ready').status, 'pending_gate')
})

test('workspace aliases share a lease, and failure invalidates an unreviewed handoff', t => {
  const project = testProject(t)
  const store = project.store
  setupIssue(store, 'C-07', 'c07-api', 'orders')
  store.registerTask('c07-ops', 'C-07', 'ops')
  const workspace = project.workspace('orders')
  const alias = join(project.directory, 'orders-link')
  symlinkSync(workspace, alias, 'dir')
  const initial = { expectedRevision: 1, expectedGeneration: 1 }
  store.claimRun({ ...initial, taskId: 'c07-api', runId: 'orders', workspace })
  const second = { ...initial, taskId: 'c07-ops', runId: 'ops', workspace: alias }
  assert.throws(() => store.claimRun(second), /UNIQUE constraint/)
  assert.throws(() => outcome(store, 'orders', 'ops', 'incorrect-repo'), /does not match/)
  assert.equal(outcome(store, 'orders', 'orders', 'unreviewed').status, 'pending_gate')
  assert.equal(store.recordRunExit('orders', false).state, 'failed')
  assert.equal(store.handoffStatus('orders', 'unreviewed'), 'superseded')
  assert.equal(outcome(store, 'orders', 'orders', 'late').status, 'superseded')
  assert.throws(() => store.recordRunExit('orders', true), /payload conflict/)
  store.claimRun(second)
  assert.equal(store.recordRunExit('ops', true).state, 'finished')
  assert.equal(outcome(store, 'ops', 'ops', 'ready').status, 'pending_gate')
})

test('a replacement attempt fences the prior run even when the spec stays unchanged', t => {
  const project = testProject(t)
  const store = project.store
  setupIssue(store, 'R-12', 'r12-api', 'orders')
  const claim = { taskId: 'r12-api', workspace: project.workspace('r12-api'), expectedRevision: 1, expectedGeneration: 1 }
  store.claimRun({ ...claim, runId: 'first' })
  store.recordRunExit('first', true)
  assert.equal(outcome(store, 'first', 'orders', 'ready').status, 'pending_gate')
  store.claimRun({ ...claim, runId: 'replacement' })
  assert.equal(store.handoffStatus('first', 'ready'), 'superseded')
  assert.equal(outcome(store, 'first', 'orders', 'late').status, 'superseded')
  assert.equal(outcome(store, 'replacement', 'orders', 'ready').status, 'pending_gate')
})
