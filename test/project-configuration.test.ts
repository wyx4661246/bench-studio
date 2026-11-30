import assert from 'node:assert/strict'
import { execFileSync } from 'node:child_process'
import { mkdirSync, mkdtempSync, readFileSync, realpathSync, rmSync, symlinkSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { DatabaseSync } from 'node:sqlite'
import { test, type TestContext } from 'node:test'
import { ProjectStore } from '../src/project-store.ts'

const digest = '1'.repeat(64)

function fixture(t: TestContext) {
  const root = realpathSync(mkdtempSync(join(tmpdir(), 'harness-config-test-')))
  const database = join(root, 'project.sqlite')
  t.after(() => rmSync(root, { recursive: true, force: true }))
  return { root, database }
}

function git(directory: string, ...args: string[]) {
  return execFileSync('git', ['-C', directory, ...args], { encoding: 'utf8', stdio: ['ignore', 'pipe', 'pipe'] }).trim()
}

function commit(directory: string, message: string) {
  git(directory, '-c', 'user.name=Test', '-c', 'user.email=test@example.invalid',
    '-c', 'commit.gpgsign=false', '-c', 'core.hooksPath=/dev/null', 'commit', '--allow-empty', '-m', message)
  return git(directory, 'rev-parse', 'HEAD')
}

test('project settings persist and reject stale or conflicting saves', t => {
  const { root, database } = fixture(t)
  const sources = join(root, 'notes')
  const alias = join(root, 'notes-link')
  mkdirSync(sources)
  symlinkSync(sources, alias, 'dir')
  const settings = {
    commandId: 'create-study', projectId: 'study', name: '雅思写作', rootDirectory: root,
    expectedRevision: 0, sourceDirectories: [sources, alias],
  }
  const initial = new ProjectStore(database)
  try {
    assert.deepEqual(initial.listProjects(), [])
    const saved = initial.saveProject(settings)
    assert.deepEqual(saved.sourceDirectories, [sources])
    assert.deepEqual(initial.saveProject({ ...settings, sourceDirectories: [alias, sources] }), saved)
    assert.throws(() => initial.saveProject({ ...settings, name: 'different payload' }), /payload conflict/)
    assert.throws(() => initial.saveProject({
      ...settings, commandId: 'bad-path', projectId: 'other', sourceDirectories: [database],
    }), /Expected a directory/)
    assert.equal(initial.getProject('other'), undefined)
  } finally {
    initial.close()
  }

  const reopened = new ProjectStore(database)
  try {
    assert.deepEqual(reopened.listProjects().map(project => project.projectId), ['study'])
    assert.equal(reopened.getProject('study')?.rootDirectory, root)
    assert.throws(() => reopened.saveProject({ ...settings, commandId: 'stale-save' }), /settings are stale/)
    const saved = reopened.saveProject({ ...settings, commandId: 'edit-study', expectedRevision: 1, name: '写作试用' })
    assert.equal(saved.revision, 2)
    assert.equal(reopened.getProject('study')?.name, '写作试用')
  } finally {
    reopened.close()
  }
})

test('repository binding pins a real commit, deduplicates aliases and scopes new tasks', t => {
  const { root, database } = fixture(t)
  const directory = join(root, 'learn-web')
  const alias = join(root, 'learn-web-link')
  mkdirSync(directory)
  symlinkSync(directory, alias, 'dir')
  git(directory, 'init', '--quiet', '--template=', '--initial-branch=fixture')
  const firstCommit = commit(directory, 'initial checkout')

  const store = new ProjectStore(database)
  try {
    for (const projectId of ['study', 'other']) {
      store.saveProject({ projectId, commandId: 'create', name: projectId, rootDirectory: root,
        sourceDirectories: [], expectedRevision: 0 })
    }
    const binding = {
      projectId: 'study', repoId: 'web', commandId: 'bind', directory: alias,
      baselineBranch: 'fixture', expectedRevision: 0,
    }
    const saved = store.bindRepository(binding)
    assert.equal(saved.directory, directory)
    assert.equal(saved.baselineCommit, firstCommit)
    assert.throws(() => store.bindRepository({ ...binding, commandId: 'alias', repoId: 'alias', directory }), /already bound as web/)
    assert.throws(() => store.bindRepository({ ...binding, commandId: 'invalid-branch', repoId: 'invalid',
      baselineBranch: 'missing' }), /baseline branch/)
    const secondCommit = commit(directory, 'advance the branch')
    assert.notEqual(secondCommit, firstCommit)
    assert.deepEqual(store.bindRepository(binding), saved)
    const updated = store.bindRepository({ ...binding, commandId: 'update', expectedRevision: 1 })
    assert.equal(updated.baselineCommit, secondCommit)
    assert.deepEqual(store.listRepositories('study'), [updated])
    assert.deepEqual(store.listRepositories('other'), [])
    assert.throws(() => store.bindRepository({ ...binding, commandId: 'stale' }), /settings are stale/)
    store.registerIssue('T-01', digest, 'study')
    store.registerIssue('T-02', digest, 'other')
    assert.equal(store.issueProject('T-01'), 'study')
    assert.equal(store.registerTask('task-01', 'T-01', 'web').taskId, 'task-01')
    assert.throws(() => store.registerTask('task-02', 'T-02', 'web'), /not bound/)
    assert.throws(() => store.registerIssue('T-01', digest, 'other'), /payload conflict/)
  } finally {
    store.close()
  }

  const reopened = new ProjectStore(database)
  try {
    assert.equal(reopened.listRepositories('study')[0]?.baselineCommit, git(directory, 'rev-parse', 'HEAD'))
    assert.equal(reopened.issueProject('T-01'), 'study')
  } finally {
    reopened.close()
  }
})

test('a version 1 database keeps issue replay, pending stops and handoff state after migration', t => {
  const { root, database } = fixture(t)
  const legacy = new DatabaseSync(database)
  try {
    legacy.exec(readFileSync(new URL('../src/schema.sql', import.meta.url), 'utf8'))
    legacy.exec('PRAGMA foreign_keys = ON; BEGIN')
    legacy.prepare('INSERT INTO issues(id, current_revision) VALUES (?, 2)').run('C-07')
    legacy.prepare('INSERT INTO specs VALUES (?, 1, ?), (?, 2, ?)').run('C-07', digest, 'C-07', '2'.repeat(64))
    legacy.prepare('INSERT INTO tasks(id, issue_id, repo_id, revision, generation) VALUES (?, ?, ?, 2, 2)')
      .run('refund', 'C-07', 'orders')
    legacy.prepare("INSERT INTO runs VALUES ('old-run', 'refund', 1, 1, ?, 'stop_requested')").run(root)
    legacy.prepare("INSERT INTO outbox VALUES ('old-run', 'request_stop', 'pending')").run()
    legacy.prepare("INSERT INTO handoffs VALUES ('old-run', 'old-build', 'orders', ?, ?, 'superseded')")
      .run('a'.repeat(40), digest)
    legacy.prepare('INSERT INTO events(command_key, kind, input, receipt) VALUES (?, ?, ?, ?)')
      .run(JSON.stringify(['IssueRegistered', 'C-07']), 'IssueRegistered',
        JSON.stringify({ issueId: 'C-07', digest }), JSON.stringify({ issueId: 'C-07', revision: 1 }))
    legacy.exec('COMMIT')
  } finally {
    legacy.close()
  }

  const store = new ProjectStore(database)
  try {
    assert.equal(store.issueProject('C-07'), 'legacy-default')
    assert.deepEqual(store.getProject('legacy-default'), {
      projectId: 'legacy-default', name: 'Default project', rootDirectory: null, sourceDirectories: null, revision: 1,
    })
    assert.deepEqual(store.registerIssue('C-07', digest), { issueId: 'C-07', revision: 1 })
    assert.deepEqual(store.pendingStops(), ['old-run'])
    assert.equal(store.handoffStatus('old-run', 'old-build'), 'superseded')
    assert.equal(store.recordRunExit('old-run', false).state, 'stopped')
    store.claimRun({ taskId: 'refund', workspace: root, expectedRevision: 2, expectedGeneration: 2, runId: 'new-run' })
  } finally {
    store.close()
  }
})
