ALTER TABLE issues ADD COLUMN title TEXT;
ALTER TABLE issues ADD COLUMN kind TEXT;
ALTER TABLE issues ADD COLUMN priority INTEGER NOT NULL DEFAULT 2;
ALTER TABLE issues ADD COLUMN origin_message_id TEXT;
ALTER TABLE tasks ADD COLUMN title TEXT;
ALTER TABLE tasks ADD COLUMN member_id TEXT;

CREATE TABLE messages (
  id TEXT PRIMARY KEY, project_id TEXT NOT NULL REFERENCES projects(id),
  body TEXT NOT NULL, member_id TEXT, created_at TEXT NOT NULL DEFAULT CURRENT_TIMESTAMP
) STRICT;

CREATE TABLE executors (
  project_id TEXT NOT NULL REFERENCES projects(id), id TEXT NOT NULL,
  kind TEXT NOT NULL CHECK (kind IN ('opencode', 'dsh')),
  executable TEXT NOT NULL, credential_env TEXT NOT NULL,
  version TEXT NOT NULL, probe TEXT NOT NULL CHECK (json_valid(probe)),
  PRIMARY KEY(project_id, id)
) STRICT;
CREATE TABLE role_versions (
  project_id TEXT NOT NULL REFERENCES projects(id), id TEXT NOT NULL, version INTEGER NOT NULL,
  title TEXT NOT NULL, instructions TEXT NOT NULL, executor_id TEXT NOT NULL,
  model TEXT NOT NULL, skills TEXT NOT NULL CHECK (json_valid(skills)),
  PRIMARY KEY(project_id, id, version),
  FOREIGN KEY(project_id, executor_id) REFERENCES executors(project_id, id)
) STRICT;
CREATE TABLE members (
  project_id TEXT NOT NULL REFERENCES projects(id), id TEXT NOT NULL, name TEXT NOT NULL,
  role_id TEXT NOT NULL, role_version INTEGER NOT NULL, concurrency INTEGER NOT NULL CHECK (concurrency BETWEEN 1 AND 8),
  PRIMARY KEY(project_id, id),
  FOREIGN KEY(project_id, role_id, role_version) REFERENCES role_versions(project_id, id, version)
) STRICT;
CREATE TABLE member_repos (
  project_id TEXT NOT NULL, member_id TEXT NOT NULL, repo_id TEXT NOT NULL, access TEXT NOT NULL CHECK (access IN ('read','write')),
  PRIMARY KEY(project_id, member_id, repo_id),
  FOREIGN KEY(project_id, member_id) REFERENCES members(project_id, id),
  FOREIGN KEY(project_id, repo_id) REFERENCES repos(project_id, id)
) STRICT;

CREATE TABLE repo_commands (
  project_id TEXT NOT NULL, repo_id TEXT NOT NULL, id TEXT NOT NULL, version INTEGER NOT NULL,
  executable TEXT NOT NULL, args TEXT NOT NULL CHECK (json_valid(args)), directory TEXT NOT NULL,
  timeout INTEGER NOT NULL CHECK (timeout BETWEEN 1000 AND 600000),
  PRIMARY KEY(project_id, repo_id, id, version),
  FOREIGN KEY(project_id, repo_id) REFERENCES repos(project_id, id)
) STRICT;
CREATE TABLE proposals (
  id TEXT PRIMARY KEY, project_id TEXT NOT NULL REFERENCES projects(id), issue_id TEXT NOT NULL REFERENCES issues(id),
  ordinal INTEGER NOT NULL, expected_revision INTEGER NOT NULL,
  digest TEXT NOT NULL, content TEXT NOT NULL CHECK (json_valid(content)),
  status TEXT NOT NULL CHECK (status IN ('pending','approved','rejected','superseded')),
  reason TEXT, UNIQUE(issue_id, ordinal)
) STRICT;
CREATE TABLE task_dependencies (
  task_id TEXT NOT NULL REFERENCES tasks(id), dependency_id TEXT NOT NULL REFERENCES tasks(id),
  PRIMARY KEY(task_id, dependency_id), CHECK(task_id != dependency_id)
) STRICT;
CREATE TABLE work_runs (
  id TEXT PRIMARY KEY, project_id TEXT NOT NULL REFERENCES projects(id), task_id TEXT NOT NULL REFERENCES tasks(id),
  member_id TEXT NOT NULL, status TEXT NOT NULL CHECK (status IN
    ('queued','preparing','running','stopping','unknown','paused','failed','ready','accepted','rejected','superseded')),
  snapshot TEXT NOT NULL CHECK (json_valid(snapshot)), workspace TEXT,
  commit_sha TEXT, artifact_digest TEXT, resume_commit TEXT, child_pid INTEGER,
  detail TEXT NOT NULL DEFAULT '', created_at TEXT NOT NULL DEFAULT CURRENT_TIMESTAMP,
  FOREIGN KEY(project_id, member_id) REFERENCES members(project_id, id)
) STRICT;
CREATE UNIQUE INDEX active_task_run ON work_runs(task_id)
  WHERE status IN ('queued','preparing','running','stopping','unknown');
CREATE TABLE run_records (
  seq INTEGER PRIMARY KEY, run_id TEXT NOT NULL REFERENCES work_runs(id),
  kind TEXT NOT NULL, body TEXT NOT NULL, created_at TEXT NOT NULL DEFAULT CURRENT_TIMESTAMP
) STRICT;
CREATE TABLE test_receipts (
  id TEXT PRIMARY KEY, run_id TEXT NOT NULL REFERENCES work_runs(id), command_id TEXT NOT NULL,
  command_version INTEGER NOT NULL, commit_sha TEXT NOT NULL,
  passed INTEGER NOT NULL CHECK (passed IN (0,1)), exit_code INTEGER, output TEXT NOT NULL
) STRICT;
CREATE TABLE interruptions (
  id TEXT PRIMARY KEY, project_id TEXT NOT NULL REFERENCES projects(id),
  run_id TEXT NOT NULL REFERENCES work_runs(id), issue_id TEXT NOT NULL REFERENCES issues(id), reason TEXT NOT NULL,
  status TEXT NOT NULL CHECK (status IN ('pending','approved','rejected'))
) STRICT;
CREATE TABLE release_bundles (
  id TEXT PRIMARY KEY, project_id TEXT NOT NULL REFERENCES projects(id),
  digest TEXT NOT NULL, manifest TEXT NOT NULL CHECK (json_valid(manifest)), destination TEXT NOT NULL,
  state TEXT NOT NULL CHECK (state IN ('pending','approved','rejected','exported','stale')),
  receipt TEXT
) STRICT;

CREATE TABLE sources (
  id TEXT PRIMARY KEY, project_id TEXT NOT NULL REFERENCES projects(id),
  label TEXT NOT NULL, origin TEXT NOT NULL, digest TEXT NOT NULL, body TEXT NOT NULL,
  status TEXT NOT NULL CHECK (status IN ('pending','local','model')),
  created_at TEXT NOT NULL DEFAULT CURRENT_TIMESTAMP,
  UNIQUE(project_id, origin, digest)
) STRICT;
CREATE TABLE memory_versions (
  project_id TEXT NOT NULL REFERENCES projects(id), id TEXT NOT NULL, version INTEGER NOT NULL,
  kind TEXT NOT NULL CHECK (kind IN ('rule','skill')), title TEXT NOT NULL,
  body TEXT NOT NULL, source_id TEXT REFERENCES sources(id),
  author_id TEXT, status TEXT NOT NULL CHECK (status IN ('candidate','published','retired')),
  PRIMARY KEY(project_id, id, version)
) STRICT;
CREATE TABLE skill_trials (
  id TEXT PRIMARY KEY, project_id TEXT NOT NULL, skill_id TEXT NOT NULL, version INTEGER NOT NULL,
  run_id TEXT NOT NULL REFERENCES work_runs(id), sample TEXT NOT NULL, UNIQUE(project_id, skill_id, version, run_id),
  FOREIGN KEY(project_id, skill_id, version) REFERENCES memory_versions(project_id, id, version)
) STRICT;
CREATE TABLE meetings (
  id TEXT PRIMARY KEY, project_id TEXT NOT NULL REFERENCES projects(id),
  kind TEXT NOT NULL CHECK(kind IN ('kickoff','retro')), trigger_id TEXT NOT NULL,
  title TEXT NOT NULL, notes TEXT NOT NULL, state TEXT NOT NULL CHECK(state IN ('open','decided')),
  CONSTRAINT unique_meeting UNIQUE(project_id, kind, trigger_id)
) STRICT;
CREATE TABLE commitments (
  project_id TEXT NOT NULL REFERENCES projects(id), id TEXT NOT NULL, version INTEGER NOT NULL,
  meeting_id TEXT NOT NULL REFERENCES meetings(id), body TEXT NOT NULL,
  PRIMARY KEY(project_id, id, version)
) STRICT;
CREATE TABLE test_scenarios (
  id TEXT PRIMARY KEY, project_id TEXT NOT NULL REFERENCES projects(id),
  commitment_id TEXT, commitment_version INTEGER, body TEXT NOT NULL,
  FOREIGN KEY(project_id, commitment_id, commitment_version) REFERENCES commitments(project_id, id, version)
) STRICT;
CREATE TABLE read_cursors (
  project_id TEXT PRIMARY KEY REFERENCES projects(id), cursor INTEGER NOT NULL
) STRICT;

PRAGMA user_version = 3;
