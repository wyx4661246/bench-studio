import { execFileSync } from 'node:child_process'
import { randomUUID } from 'node:crypto'
import { readFileSync, realpathSync, rmSync, statSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { dirname, isAbsolute, join, resolve } from 'node:path'
import { DatabaseSync } from 'node:sqlite'

type Approval = {
  commandId: string
  issueId: string
  expectedRevision: number
  revision: number
  digest: string
  impactedTaskIds: string[]
}
type Run = {
  taskId: string
  runId: string
  workspace: string
  expectedRevision: number
  expectedGeneration: number
}
type Artifact = {
  runId: string
  sourceEventId: string
  repoId: string
  commitSha: string
  digest: string
}
type HandoffStatus = 'pending_gate' | 'superseded'

type Project = {
  projectId: string
  name: string
  rootDirectory: string | null
  sourceDirectories: string[] | null
  revision: number
}

type SaveProject = {
  commandId: string
  projectId: string
  expectedRevision: number
  name: string
  rootDirectory: string
  sourceDirectories: string[]
}

type BindRepository = {
  commandId: string
  projectId: string
  repoId: string
  expectedRevision: number
  directory: string
  baselineBranch: string
}

type Repository = {
  projectId: string
  repoId: string
  directory: string
  gitCommonDirectory: string
  baselineBranch: string
  baselineCommit: string
  revision: number
}

const legacyProjectId = 'legacy-default'

function requireDigest(digest: string) {
  if (!/^[0-9a-f]{64}$/.test(digest)) throw new Error('Expected a lowercase SHA-256 digest')
}

export function canonicalDirectory(path: string) {
  if (!isAbsolute(path)) throw new Error('Expected an absolute directory path')
  const canonical = realpathSync(path)
  if (!statSync(canonical).isDirectory()) throw new Error('Expected a directory')
  return canonical
}

export function readGitBytes(directory: string, ...args: string[]) {
  const env: NodeJS.ProcessEnv = { ...process.env, GIT_OPTIONAL_LOCKS: '0' }
  delete env.GIT_DIR
  delete env.GIT_WORK_TREE
  delete env.GIT_COMMON_DIR
  return execFileSync('git', ['-C', directory, ...args], {
    stdio: ['ignore', 'pipe', 'pipe'],
    timeout: 10000,
    maxBuffer: 12 * 1024 * 1024,
    env,
  })
}

export function readGit(directory: string, ...args: string[]) {
  return readGitBytes(directory,...args).toString('utf8').replace(/\n$/, '')
}

function toProject(row: Record<string, unknown>): Project {
  return {
    projectId: String(row.id),
    name: String(row.name),
    rootDirectory: row.root_directory === null ? null : String(row.root_directory),
    sourceDirectories: row.source_directories === null ? null : JSON.parse(String(row.source_directories)),
    revision: Number(row.revision),
  }
}

export class ProjectStore {
  protected db: DatabaseSync
  protected readonly storageDir: string
  protected readonly instanceId = randomUUID().slice(0, 12)
  protected readonly inMemory: boolean

  constructor(path: string) {
    this.inMemory = path === ':memory:'
    this.storageDir = this.inMemory ? join(tmpdir(), 'bench-inmem-vault', this.instanceId) : dirname(resolve(path))
    this.db = new DatabaseSync(path)
    try {
      this.db.exec('PRAGMA busy_timeout = 5000; PRAGMA journal_mode = WAL; PRAGMA synchronous = FULL;')
      const startVersion = Number(this.db.prepare('PRAGMA user_version').get()?.user_version ?? 0)
      if (startVersion < 23) this.db.exec('PRAGMA foreign_keys = OFF;')
      this.transaction(() => {
        let version = startVersion
        if (version === 0) {
          this.db.exec(readFileSync(new URL('./schema.sql', import.meta.url), 'utf8'))
          version = 1
        }
        if (version === 1) {
          this.db.exec(readFileSync(new URL('./migrations/002-project-configuration.sql', import.meta.url), 'utf8'))
          version = 2
        }
        if (version === 2) {
          this.db.exec(readFileSync(new URL('./migrations/003-team-workspace.sql', import.meta.url), 'utf8'))
          version = 3
        }
        if (version === 3) {
          this.db.exec(readFileSync(new URL('./migrations/004-analysis-and-operations.sql', import.meta.url), 'utf8'))
          version = 4
        }
        if (version === 4) {
          this.db.exec(readFileSync(new URL('./migrations/005-company.sql', import.meta.url), 'utf8'))
          version = 5
        }
        if (version === 5) {
          this.db.exec(readFileSync(new URL('./migrations/006-analysis-attempts.sql', import.meta.url),'utf8'))
          version = 6
        }
        if (version === 6) {
          this.db.exec(readFileSync(new URL('./migrations/007-studio-conversations.sql', import.meta.url),'utf8'))
          version = 7
        }
        if (version === 7) {
          this.db.exec(readFileSync(new URL('./migrations/008-chat-replies.sql', import.meta.url),'utf8'))
          version = 8
        }
        if (version === 8) {
          this.db.exec(readFileSync(new URL('./migrations/009-v3-core-pipeline.sql', import.meta.url),'utf8'))
          version = 9
        }
        if (version === 9) {
          this.db.exec(readFileSync(new URL('./migrations/010-streaming-and-usage.sql', import.meta.url),'utf8'))
          version = 10
        }
        if (version === 10) {
          this.db.exec(readFileSync(new URL('./migrations/011-os-and-mcp.sql', import.meta.url),'utf8'))
          version = 11
        }
        if (version === 11) {
          this.db.exec(readFileSync(new URL('./migrations/012-quality-gates.sql', import.meta.url),'utf8'))
          version = 12
        }
        if (version === 12) {
          this.db.exec(readFileSync(new URL('./migrations/013-stage-artifacts-and-milestones.sql', import.meta.url),'utf8'))
          version = 13
        }
        if (version === 13) {
          this.db.exec(readFileSync(new URL('./migrations/014-stage-gates-and-reviews.sql', import.meta.url),'utf8'))
          version = 14
        }
        if (version === 14) {
          this.db.exec(readFileSync(new URL('./migrations/015-project-constitution.sql', import.meta.url),'utf8'))
          version = 15
        }
        if (version === 15) {
          this.db.exec(readFileSync(new URL('./migrations/016-ui-designer-role.sql', import.meta.url),'utf8'))
          version = 16
        }
        if (version === 16) {
          this.db.exec(readFileSync(new URL('./migrations/017-person-agent-memory.sql', import.meta.url),'utf8'))
          version = 17
        }
        if (version === 17) {
          this.db.exec(readFileSync(new URL('./migrations/018-proactive-agents.sql', import.meta.url),'utf8'))
          version = 18
        }
        if (version === 18) {
          this.db.exec(readFileSync(new URL('./migrations/019-agent-handoffs.sql', import.meta.url),'utf8'))
          version = 19
        }
        if (version === 19) {
          this.db.exec(readFileSync(new URL('./migrations/020-prototypes-and-delegation.sql', import.meta.url),'utf8'))
          version = 20
        }
        if (version === 20) {
          this.db.exec(readFileSync(new URL('./migrations/021-owner-profile-and-reflections.sql', import.meta.url),'utf8'))
          version = 21
        }
        if (version === 21) {
          this.db.exec(readFileSync(new URL('./migrations/022-autonomy-and-employee-scope.sql', import.meta.url),'utf8'))
          version = 22
        }
        if (version === 22) {
          this.db.exec(readFileSync(new URL('./migrations/023-scale-profile-and-specialists.sql', import.meta.url),'utf8'))
          version = 23
        }
        if (version === 23) {
          this.db.exec(readFileSync(new URL('./migrations/024-prd-clarification-sessions.sql', import.meta.url),'utf8'))
          version = 24
        }
        if (version === 24) {
          this.db.exec(readFileSync(new URL('./migrations/025-product-research-sessions.sql', import.meta.url),'utf8'))
          version = 25
        }
        if (version === 25) {
          this.db.exec(readFileSync(new URL('./migrations/026-capability-discovery.sql', import.meta.url),'utf8'))
          version = 26
        }
        if (version === 26) {
          this.db.exec(readFileSync(new URL('./migrations/027-architecture-choices.sql', import.meta.url),'utf8'))
          version = 27
        }
        if (version === 27) {
          this.db.exec(readFileSync(new URL('./migrations/028-arch-clarification-sessions.sql', import.meta.url),'utf8'))
          version = 28
        }
        if (version === 28) {
          this.db.exec(readFileSync(new URL('./migrations/029-role-task-pool.sql', import.meta.url),'utf8'))
          version = 29
        }
        if (version === 29) {
          this.db.exec(readFileSync(new URL('./migrations/030-step-by-step-gate-mode.sql', import.meta.url),'utf8'))
          version = 30
        }
        if (version === 30) {
          this.db.exec(readFileSync(new URL('./migrations/031-project-infra-bindings.sql', import.meta.url),'utf8'))
          version = 31
        }
        if (version === 31) {
          this.db.exec(readFileSync(new URL('./migrations/032-project-waves-and-blueprints.sql', import.meta.url),'utf8'))
          version = 32
        }
        if (version === 32) {
          this.db.exec(readFileSync(new URL('./migrations/033-model-connection-secrets.sql', import.meta.url),'utf8'))
          version = 33
        }
        if (version === 33) {
          this.db.exec(readFileSync(new URL('./migrations/034-checkpoints-and-approvals.sql', import.meta.url),'utf8'))
          version = 34
        }
        if (version === 34) {
          this.db.exec(readFileSync(new URL('./migrations/035-mcp-and-runtime-hardening.sql', import.meta.url),'utf8'))
          version = 35
        } else if (version !== 35) {
          throw new Error('Unsupported project database version')
        }
      })
      this.db.exec('PRAGMA foreign_keys = ON;')
    } catch (error) {
      this.db.close()
      throw error
    }
  }

  close() {
    this.db.close()
    if (this.inMemory) {
      try { rmSync(this.storageDir, { recursive: true, force: true }) } catch { /* ignore */ }
    }
  }

  protected transaction<T>(work: () => T): T {
    this.db.exec('BEGIN IMMEDIATE')
    try {
      const result = work()
      this.db.exec('COMMIT')
      return result
    } catch (error) {
      this.db.exec('ROLLBACK')
      throw error
    }
  }

  protected command<T>(kind: string, id: string[], input: object, apply: () => T): T {
    return this.transaction(() => {
      const key = JSON.stringify([kind, ...id])
      const payload = JSON.stringify(input)
      const existing = this.db.prepare('SELECT input, receipt FROM events WHERE command_key = ?').get(key)
      if (existing) {
        if (existing.input !== payload) throw new Error('Command payload conflict')
        return JSON.parse(String(existing.receipt)) as T
      }
      const receipt = apply()
      this.db.prepare('INSERT INTO events(command_key, kind, input, receipt) VALUES (?, ?, ?, ?)')
        .run(key, kind, payload, JSON.stringify(receipt))
      return receipt
    })
  }

  saveProject(settings: SaveProject): Project {
    const { commandId, projectId, expectedRevision, rootDirectory } = settings
    const name = settings.name.trim()
    const sourceDirectories = [...new Set(settings.sourceDirectories)].sort()
    if (!commandId.trim() || !projectId.trim() || !name) throw new Error('Command ID, project ID and name are required')
    const input = { projectId, expectedRevision, name, rootDirectory, sourceDirectories }
    return this.command('ProjectSaved', [projectId, commandId], input, () => this.writeProject(input))
  }

  protected writeProject({ projectId, expectedRevision, name, rootDirectory, sourceDirectories }: Omit<SaveProject,'commandId'>): Project {
    const current = this.getProject(projectId)
    if ((current?.revision ?? 0) !== expectedRevision) throw new Error('Project settings are stale')
    if (!current && projectId === legacyProjectId) throw new Error('Project ID is reserved')
    const root = canonicalDirectory(rootDirectory)
    const sources = [...new Set(sourceDirectories.map(canonicalDirectory))].sort()
    const revision = expectedRevision + 1
    this.db.prepare(`
      INSERT INTO projects(id, name, root_directory, source_directories, revision) VALUES (?, ?, ?, ?, ?)
      ON CONFLICT(id) DO UPDATE SET name = excluded.name, root_directory = excluded.root_directory,
        source_directories = excluded.source_directories, revision = excluded.revision
    `).run(projectId, name, root, JSON.stringify(sources), revision)
    return { projectId, name, rootDirectory: root, sourceDirectories: sources, revision }
  }

  getProject(projectId: string): Project | undefined {
    const row = this.db.prepare('SELECT * FROM projects WHERE id = ?').get(projectId)
    return row && toProject(row)
  }

  listProjects(): Project[] {
    return this.db.prepare('SELECT * FROM projects ORDER BY id').all().map(toProject)
  }

  bindRepository(binding: BindRepository): Repository {
    const { commandId, projectId, repoId, expectedRevision, directory, baselineBranch } = binding
    if (!commandId.trim() || !repoId.trim() || !baselineBranch.trim()) {
      throw new Error('Command ID, repository ID and baseline branch are required')
    }
    const input = { projectId, repoId, expectedRevision, directory, baselineBranch }
    return this.command('RepositoryBound', [projectId, commandId], input, () => {
      if (!this.getProject(projectId)) throw new Error('Unknown project')
      const current = this.db.prepare('SELECT revision, git_common_directory FROM repos WHERE project_id = ? AND id = ?')
        .get(projectId, repoId)
      if ((current?.revision ?? 0) !== expectedRevision) throw new Error('Repository settings are stale')
      const root = canonicalDirectory(directory)
      const baselineRef = `refs/heads/${baselineBranch}`
      let checkoutRoot: string
      let gitCommonDirectory: string
      let baselineCommit: string
      try {
        checkoutRoot = canonicalDirectory(readGit(root, 'rev-parse', '--show-toplevel'))
        gitCommonDirectory = canonicalDirectory(readGit(root, 'rev-parse', '--path-format=absolute', '--git-common-dir'))
        readGit(root, 'check-ref-format', baselineRef)
        baselineCommit = readGit(root, 'rev-parse', '--verify', '--end-of-options', `${baselineRef}^{commit}`)
      } catch (error) {
        throw new Error('Could not resolve the Git checkout and local baseline branch', { cause: error })
      }
      if (checkoutRoot !== root) throw new Error('Expected the Git checkout root directory')
      if (current && current.git_common_directory !== gitCommonDirectory) {
        throw new Error('Use a new repository ID to bind a different Git repository')
      }
      const duplicate = this.db.prepare(`
        SELECT id FROM repos WHERE project_id = ? AND git_common_directory = ? AND id != ?
      `).get(projectId, gitCommonDirectory, repoId)
      if (duplicate) throw new Error(`Git repository is already bound as ${duplicate.id}`)
      const revision = expectedRevision + 1
      this.db.prepare(`
        INSERT INTO repos(project_id, id, directory, git_common_directory, baseline_branch, baseline_commit, revision)
        VALUES (?, ?, ?, ?, ?, ?, ?)
        ON CONFLICT(project_id, id) DO UPDATE SET directory = excluded.directory,
          git_common_directory = excluded.git_common_directory, baseline_branch = excluded.baseline_branch,
          baseline_commit = excluded.baseline_commit, revision = excluded.revision
      `).run(projectId, repoId, root, gitCommonDirectory, baselineBranch, baselineCommit, revision)
      return { projectId, repoId, directory: root, gitCommonDirectory, baselineBranch, baselineCommit, revision }
    })
  }

  listRepositories(projectId: string): Repository[] {
    const rows = this.db.prepare(`
      SELECT project_id AS projectId, id AS repoId, directory, git_common_directory AS gitCommonDirectory,
        baseline_branch AS baselineBranch, baseline_commit AS baselineCommit, revision
      FROM repos WHERE project_id = ? ORDER BY id
    `).all(projectId)
    return rows.map(row => ({
      projectId: String(row.projectId),
      repoId: String(row.repoId),
      directory: String(row.directory),
      gitCommonDirectory: String(row.gitCommonDirectory),
      baselineBranch: String(row.baselineBranch),
      baselineCommit: String(row.baselineCommit),
      revision: Number(row.revision),
    }))
  }

  issueProject(issueId: string): string | undefined {
    const value = this.db.prepare('SELECT project_id FROM issues WHERE id = ?').get(issueId)?.project_id
    return typeof value === 'string' ? value : undefined
  }

  registerIssue(issueId: string, digest: string, projectId = legacyProjectId) {
    requireDigest(digest)
    const input = projectId === legacyProjectId ? { issueId, digest } : { issueId, digest, projectId }
    return this.command('IssueRegistered', [issueId], input, () => {
      if (projectId === legacyProjectId) {
        this.db.prepare('INSERT OR IGNORE INTO projects(id, name, revision) VALUES (?, ?, 1)')
          .run(legacyProjectId, 'Default project')
      } else if (!this.getProject(projectId)) {
        throw new Error('Unknown project')
      }
      this.db.prepare('INSERT INTO issues(id, project_id) VALUES (?, ?)').run(issueId, projectId)
      this.db.prepare('INSERT INTO specs(issue_id, revision, digest) VALUES (?, 1, ?)').run(issueId, digest)
      return { issueId, revision: 1 }
    })
  }

  registerTask(taskId: string, issueId: string, repoId: string) {
    return this.command('TaskRegistered', [taskId], { taskId, issueId, repoId }, () => {
      const projectId = this.issueProject(issueId)
      if (!projectId) throw new Error('Unknown issue')
      if (projectId !== legacyProjectId && !this.db.prepare('SELECT 1 FROM repos WHERE project_id = ? AND id = ?')
        .get(projectId, repoId)) {
        throw new Error('Repository is not bound to the issue project')
      }
      const result = this.db.prepare(
        'INSERT INTO tasks(id, issue_id, repo_id, revision) SELECT ?, id, ?, current_revision FROM issues WHERE id = ?',
      ).run(taskId, repoId, issueId)
      if (result.changes !== 1) throw new Error('Unknown issue')
      return { taskId }
    })
  }

  claimRun(run: Run) {
    const { runId, taskId, expectedRevision, expectedGeneration } = run
    const workspace = realpathSync(run.workspace)
    if (!statSync(workspace).isDirectory()) throw new Error('Run workspace must be a directory')
    const input = { runId, taskId, workspace, expectedRevision, expectedGeneration }
    return this.command('RunClaimed', [runId], input, () => {
      const result = this.db.prepare(`
        INSERT INTO runs(id, task_id, revision, generation, workspace, state)
        SELECT ?, id, revision, generation, ?, 'active'
        FROM tasks WHERE id = ? AND revision = ? AND generation = ?
      `).run(runId, workspace, taskId, expectedRevision, expectedGeneration)
      if (result.changes !== 1) throw new Error('Task version changed before claim')
      this.db.prepare('UPDATE tasks SET current_run_id = ? WHERE id = ?').run(runId, taskId)
      this.db.prepare(`
        UPDATE handoffs SET status = 'superseded'
        WHERE status = 'pending_gate' AND run_id IN (SELECT id FROM runs WHERE task_id = ? AND id != ?)
      `).run(taskId, runId)
      return { runId }
    })
  }

  approveSpec(approval: Approval) {
    const { commandId, issueId, expectedRevision, revision, digest } = approval
    const impactedTaskIds = [...new Set(approval.impactedTaskIds)].sort()
    requireDigest(digest)
    if (!Number.isSafeInteger(revision) || revision !== expectedRevision + 1) throw new Error('Expected the next spec revision')
    const input = { issueId, expectedRevision, revision, digest, impactedTaskIds }
    return this.command('SpecApproved', [commandId], input, () => this.applySpec(input))
  }

  protected applySpec({ issueId, expectedRevision, revision, digest, impactedTaskIds }: Omit<Approval, 'commandId'>) {
    const updated = this.db.prepare('UPDATE issues SET current_revision = ? WHERE id = ? AND current_revision = ?')
      .run(revision, issueId, expectedRevision)
    if (updated.changes !== 1) throw new Error('Spec approval is stale')
    this.db.prepare('INSERT INTO specs VALUES (?, ?, ?)').run(issueId, revision, digest)
    for (const taskId of impactedTaskIds) {
      const changed = this.db.prepare('UPDATE tasks SET generation = generation + 1, revision = ?, current_run_id = NULL WHERE id = ? AND issue_id = ?')
        .run(revision, taskId, issueId)
      if (changed.changes !== 1) throw new Error('Impacted task is outside the approved issue')
      this.db.prepare(`
        UPDATE handoffs SET status = 'superseded'
        WHERE status = 'pending_gate' AND run_id IN (SELECT id FROM runs WHERE task_id = ?)
      `).run(taskId)
      this.db.prepare(`
        INSERT INTO outbox(run_id, action, state)
        SELECT id, 'request_stop', 'pending' FROM runs WHERE task_id = ? AND state = 'active'
      `).run(taskId)
      this.db.prepare("UPDATE runs SET state = 'stop_requested' WHERE task_id = ? AND state = 'active'").run(taskId)
    }
    return { issueId, revision, impactedTaskIds }
  }

  submitHandoff(artifact: Artifact) {
    const { runId, sourceEventId, repoId, commitSha, digest } = artifact
    requireDigest(digest)
    if (!/^([0-9a-f]{40}|[0-9a-f]{64})$/.test(commitSha)) throw new Error('Expected a complete Git commit hash')
    const input = { runId, sourceEventId, repoId, commitSha, digest }
    return this.command('HandoffSubmitted', [runId, sourceEventId], input, () => {
      const run = this.db.prepare(`
        SELECT tasks.repo_id AS repo, runs.state,
          runs.id = tasks.current_run_id AND runs.revision = tasks.revision AND runs.generation = tasks.generation AS current
        FROM runs JOIN tasks ON tasks.id = runs.task_id WHERE runs.id = ?
      `).get(runId)
      if (!run || run.repo !== repoId) throw new Error('Artifact repository does not match run')
      const status: HandoffStatus = run.current && ['active', 'finished'].includes(String(run.state))
        ? 'pending_gate'
        : 'superseded'
      this.db.prepare('INSERT INTO handoffs VALUES (?, ?, ?, ?, ?, ?)')
        .run(runId, sourceEventId, repoId, commitSha, digest, status)
      return { runId, sourceEventId, status }
    })
  }

  recordRunExit(runId: string, succeeded: boolean) {
    return this.command('RunExited', [runId], { runId, succeeded }, () => {
      const outcome = succeeded ? 'finished' : 'failed'
      const exited = this.db.prepare(`
        UPDATE runs SET state = CASE state WHEN 'stop_requested' THEN 'stopped' ELSE ? END
        WHERE id = ? AND state IN ('active', 'stop_requested')
        RETURNING state
      `).get(outcome, runId)
      if (!exited) throw new Error('Run cannot accept an exit receipt')
      if (exited.state !== 'finished') {
        this.db.prepare("UPDATE handoffs SET status = 'superseded' WHERE run_id = ? AND status = 'pending_gate'").run(runId)
      }
      this.db.prepare("UPDATE outbox SET state = 'acknowledged' WHERE run_id = ?").run(runId)
      return { runId, state: exited.state }
    })
  }

  handoffStatus(runId: string, sourceEventId: string): HandoffStatus | undefined {
    return this.db.prepare('SELECT status FROM handoffs WHERE run_id = ? AND source_event_id = ?')
      .get(runId, sourceEventId)?.status as HandoffStatus | undefined
  }

  pendingStops() {
    return this.db.prepare("SELECT run_id AS runId FROM outbox WHERE state = 'pending' ORDER BY run_id")
      .all().map(row => String(row.runId))
  }
}
