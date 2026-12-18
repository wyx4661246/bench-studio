-- Stage Artifacts & Multi-Milestone Sequential Tasks (v0.7)

CREATE TABLE IF NOT EXISTS project_artifacts (
  project_id TEXT NOT NULL,
  issue_id TEXT NOT NULL,
  stage_id TEXT NOT NULL,
  title TEXT NOT NULL,
  path TEXT NOT NULL DEFAULT '',
  kind TEXT NOT NULL DEFAULT 'doc',
  content TEXT NOT NULL DEFAULT '',
  check_status TEXT NOT NULL DEFAULT 'pending',
  check_detail TEXT NOT NULL DEFAULT '',
  updated_at TEXT NOT NULL DEFAULT CURRENT_TIMESTAMP,
  PRIMARY KEY (project_id, issue_id, stage_id)
);

ALTER TABLE tasks ADD COLUMN milestone_id TEXT;
ALTER TABLE tasks ADD COLUMN milestone_goal TEXT;
ALTER TABLE tasks ADD COLUMN stage_kind TEXT NOT NULL DEFAULT 'build';

PRAGMA user_version = 13;
