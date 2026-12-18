-- Unified Role Priority Task Pool, Smart Chat Routing & Mid-Flight Steer (v0.38)

CREATE TABLE IF NOT EXISTS role_task_pool (
  id TEXT PRIMARY KEY,
  project_id TEXT REFERENCES projects(id),
  room TEXT NOT NULL DEFAULT '',
  employee_id TEXT REFERENCES company_employees(id),
  member_id TEXT,
  role_id TEXT NOT NULL DEFAULT 'pm',
  assignee_name TEXT NOT NULL,
  priority INTEGER NOT NULL DEFAULT 1,
  lane TEXT NOT NULL CHECK (lane IN ('fast_chat', 'heavy_work', 'analysis')),
  kind TEXT NOT NULL,
  title TEXT NOT NULL,
  payload_json TEXT NOT NULL DEFAULT '{}',
  repo_id TEXT,
  source_message_id TEXT,
  ref_id TEXT,
  state TEXT NOT NULL DEFAULT 'queued' CHECK (state IN ('queued', 'running', 'done', 'superseded', 'cancelled', 'failed')),
  route_reason TEXT NOT NULL DEFAULT '',
  result_summary TEXT NOT NULL DEFAULT '',
  created_at TEXT NOT NULL DEFAULT CURRENT_TIMESTAMP,
  updated_at TEXT NOT NULL DEFAULT CURRENT_TIMESTAMP
) STRICT;

CREATE INDEX IF NOT EXISTS idx_role_task_pool_sched
  ON role_task_pool(state, priority, created_at);

CREATE INDEX IF NOT EXISTS idx_role_task_pool_emp
  ON role_task_pool(employee_id, state);

CREATE INDEX IF NOT EXISTS idx_role_task_pool_ref
  ON role_task_pool(ref_id);

PRAGMA user_version = 29;
