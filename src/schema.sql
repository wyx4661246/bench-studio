CREATE TABLE issues (
  id TEXT PRIMARY KEY,
  current_revision INTEGER NOT NULL DEFAULT 1,
  FOREIGN KEY (id, current_revision) REFERENCES specs(issue_id, revision)
    DEFERRABLE INITIALLY DEFERRED
) STRICT;

CREATE TABLE specs (
  issue_id TEXT NOT NULL REFERENCES issues(id),
  revision INTEGER NOT NULL CHECK (revision > 0),
  digest TEXT NOT NULL,
  PRIMARY KEY (issue_id, revision)
) STRICT;

CREATE TABLE tasks (
  id TEXT PRIMARY KEY,
  issue_id TEXT NOT NULL,
  repo_id TEXT NOT NULL,
  revision INTEGER NOT NULL,
  generation INTEGER NOT NULL DEFAULT 1,
  current_run_id TEXT REFERENCES runs(id),
  FOREIGN KEY (issue_id, revision) REFERENCES specs(issue_id, revision)
) STRICT;

CREATE TABLE runs (
  id TEXT PRIMARY KEY,
  task_id TEXT NOT NULL REFERENCES tasks(id),
  revision INTEGER NOT NULL,
  generation INTEGER NOT NULL,
  workspace TEXT NOT NULL,
  state TEXT NOT NULL CHECK (state IN ('active', 'stop_requested', 'stopped', 'finished', 'failed'))
) STRICT;

CREATE UNIQUE INDEX one_active_writer_per_task ON runs(task_id)
  WHERE state IN ('active', 'stop_requested');
CREATE UNIQUE INDEX one_active_writer_per_workspace ON runs(workspace)
  WHERE state IN ('active', 'stop_requested');

CREATE TABLE handoffs (
  run_id TEXT NOT NULL REFERENCES runs(id),
  source_event_id TEXT NOT NULL,
  repo_id TEXT NOT NULL,
  commit_sha TEXT NOT NULL,
  digest TEXT NOT NULL,
  status TEXT NOT NULL CHECK (status IN ('pending_gate', 'superseded')),
  PRIMARY KEY (run_id, source_event_id)
) STRICT;

CREATE TABLE events (
  seq INTEGER PRIMARY KEY,
  command_key TEXT NOT NULL UNIQUE,
  kind TEXT NOT NULL,
  input TEXT NOT NULL,
  receipt TEXT NOT NULL
) STRICT;

CREATE TABLE outbox (
  run_id TEXT PRIMARY KEY REFERENCES runs(id),
  action TEXT NOT NULL CHECK (action = 'request_stop'),
  state TEXT NOT NULL CHECK (state IN ('pending', 'acknowledged'))
) STRICT;

PRAGMA user_version = 1;
