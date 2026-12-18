CREATE TABLE model_connections (
  id TEXT PRIMARY KEY,
  name TEXT NOT NULL,
  protocol TEXT NOT NULL CHECK (protocol IN ('openai','anthropic','ollama')),
  base_url TEXT NOT NULL,
  credential_env TEXT NOT NULL DEFAULT '',
  default_model TEXT NOT NULL,
  thinking INTEGER NOT NULL DEFAULT 1 CHECK (thinking IN (0,1)),
  probe TEXT NOT NULL DEFAULT '{}' CHECK (json_valid(probe)),
  updated_at TEXT NOT NULL DEFAULT CURRENT_TIMESTAMP
) STRICT;

CREATE TABLE role_model_bindings (
  role_id TEXT PRIMARY KEY,
  connection_id TEXT NOT NULL REFERENCES model_connections(id),
  model TEXT NOT NULL,
  thinking INTEGER NOT NULL DEFAULT 1 CHECK (thinking IN (0,1)),
  tool_profile TEXT NOT NULL DEFAULT 'scoped_write' CHECK (tool_profile IN ('readonly','scoped_write','qa_verify'))
) STRICT;

ALTER TABLE work_runs ADD COLUMN attempt INTEGER NOT NULL DEFAULT 1;
ALTER TABLE work_runs ADD COLUMN parent_run_id TEXT;
ALTER TABLE work_runs ADD COLUMN auto_accept INTEGER NOT NULL DEFAULT 0;

CREATE TABLE project_pipelines (
  project_id TEXT NOT NULL REFERENCES projects(id),
  issue_id TEXT NOT NULL REFERENCES issues(id),
  mode TEXT NOT NULL DEFAULT 'auto' CHECK (mode IN ('manual','auto')),
  stage TEXT NOT NULL DEFAULT 'planning' CHECK (stage IN ('planning','awaiting_spec','building','integrating','awaiting_release','released','paused')),
  max_auto_repairs INTEGER NOT NULL DEFAULT 2,
  preview_command TEXT NOT NULL DEFAULT '',
  updated_at TEXT NOT NULL DEFAULT CURRENT_TIMESTAMP,
  PRIMARY KEY (project_id, issue_id)
) STRICT;

ALTER TABLE chat_replies ADD COLUMN actions TEXT NOT NULL DEFAULT '[]';

PRAGMA user_version = 9;
