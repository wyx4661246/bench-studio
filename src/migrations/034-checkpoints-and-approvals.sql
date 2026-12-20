CREATE TABLE IF NOT EXISTS run_checkpoints (
  id TEXT PRIMARY KEY,
  project_id TEXT NOT NULL REFERENCES projects(id),
  run_id TEXT NOT NULL REFERENCES work_runs(id),
  step INTEGER NOT NULL,
  tool_name TEXT NOT NULL,
  touched_path TEXT NOT NULL DEFAULT '',
  summary TEXT NOT NULL DEFAULT '',
  tree_commit TEXT NOT NULL,
  created_at TEXT NOT NULL DEFAULT CURRENT_TIMESTAMP
) STRICT;
CREATE INDEX IF NOT EXISTS idx_run_checkpoints_run ON run_checkpoints(run_id, step DESC);

CREATE TABLE IF NOT EXISTS tool_approvals (
  id TEXT PRIMARY KEY,
  project_id TEXT NOT NULL REFERENCES projects(id),
  run_id TEXT NOT NULL REFERENCES work_runs(id),
  step INTEGER NOT NULL,
  tool_name TEXT NOT NULL,
  args_json TEXT NOT NULL CHECK (json_valid(args_json)),
  risk_level TEXT NOT NULL DEFAULT 'medium' CHECK (risk_level IN ('low','medium','high')),
  preview_diff TEXT NOT NULL DEFAULT '',
  status TEXT NOT NULL DEFAULT 'pending' CHECK (status IN ('pending','approved','approved_session','rejected')),
  decision_reason TEXT NOT NULL DEFAULT '',
  created_at TEXT NOT NULL DEFAULT CURRENT_TIMESTAMP,
  decided_at TEXT
) STRICT;
CREATE INDEX IF NOT EXISTS idx_tool_approvals_proj ON tool_approvals(project_id, status, created_at DESC);

ALTER TABLE project_pipelines ADD COLUMN permission_mode TEXT NOT NULL DEFAULT 'auto';

PRAGMA user_version = 34;
