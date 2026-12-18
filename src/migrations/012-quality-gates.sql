-- Feature Coverage Ledger (Anthropic feature_list.json pattern) & Quality Gate Reports

CREATE TABLE IF NOT EXISTS project_features (
  project_id TEXT NOT NULL,
  issue_id TEXT NOT NULL,
  id TEXT NOT NULL,
  title TEXT NOT NULL,
  acceptance TEXT NOT NULL,
  status TEXT NOT NULL DEFAULT 'failing',
  evidence TEXT NOT NULL DEFAULT '',
  updated_at TEXT NOT NULL DEFAULT CURRENT_TIMESTAMP,
  PRIMARY KEY (project_id, issue_id, id)
);

ALTER TABLE work_runs ADD COLUMN quality_report TEXT NOT NULL DEFAULT '{}';

PRAGMA user_version = 12;
