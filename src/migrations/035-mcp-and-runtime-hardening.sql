-- Migration 035: MCP HTTP/SSE persistence, work_runs runtime_mode, repo_trust & checkpoint fidelity

ALTER TABLE mcp_servers ADD COLUMN transport TEXT NOT NULL DEFAULT 'stdio';
ALTER TABLE mcp_servers ADD COLUMN url TEXT NOT NULL DEFAULT '';
ALTER TABLE mcp_servers ADD COLUMN headers_json TEXT NOT NULL DEFAULT '{}';

ALTER TABLE work_runs ADD COLUMN runtime_mode TEXT NOT NULL DEFAULT 'external';

ALTER TABLE run_checkpoints ADD COLUMN todos_json TEXT NOT NULL DEFAULT '[]';
ALTER TABLE run_checkpoints ADD COLUMN progress_json TEXT NOT NULL DEFAULT '[]';

CREATE TABLE IF NOT EXISTS repo_trust (
  id TEXT PRIMARY KEY,
  project_id TEXT NOT NULL DEFAULT '',
  repo_id TEXT NOT NULL DEFAULT '',
  directory TEXT NOT NULL,
  trust_hash TEXT NOT NULL,
  hooks_hash TEXT NOT NULL DEFAULT '',
  mcp_hash TEXT NOT NULL DEFAULT '',
  approved_by TEXT NOT NULL DEFAULT 'owner',
  status TEXT NOT NULL DEFAULT 'approved' CHECK(status IN ('approved', 'revoked')),
  created_at TEXT NOT NULL DEFAULT CURRENT_TIMESTAMP,
  updated_at TEXT NOT NULL DEFAULT CURRENT_TIMESTAMP,
  UNIQUE(project_id, directory, trust_hash)
);
CREATE INDEX IF NOT EXISTS idx_repo_trust_dir ON repo_trust(directory, status);

CREATE INDEX IF NOT EXISTS idx_work_runs_status ON work_runs(status);
CREATE INDEX IF NOT EXISTS idx_role_task_pool_lane_state ON role_task_pool(state, lane, priority, created_at);

PRAGMA user_version = 35;
