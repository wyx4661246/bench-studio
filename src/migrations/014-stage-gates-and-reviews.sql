-- Stage Gates, Configurable Approval Mode & Cross-Role Peer Reviews (v0.8)

CREATE TABLE project_pipelines_v14 (
  project_id TEXT NOT NULL REFERENCES projects(id),
  issue_id TEXT NOT NULL REFERENCES issues(id),
  mode TEXT NOT NULL DEFAULT 'auto' CHECK (mode IN ('manual','auto')),
  stage TEXT NOT NULL DEFAULT 'planning' CHECK (stage IN (
    'planning','awaiting_spec','building','awaiting_design_gate','awaiting_milestone_gate','integrating','awaiting_release','released','paused'
  )),
  max_auto_repairs INTEGER NOT NULL DEFAULT 2,
  preview_command TEXT NOT NULL DEFAULT '',
  gate_mode TEXT NOT NULL DEFAULT 'standard' CHECK (gate_mode IN ('fast','standard','milestone')),
  pending_gate_run_id TEXT,
  pending_gate_stage TEXT,
  updated_at TEXT NOT NULL DEFAULT CURRENT_TIMESTAMP,
  PRIMARY KEY (project_id, issue_id)
) STRICT;

INSERT INTO project_pipelines_v14(project_id,issue_id,mode,stage,max_auto_repairs,preview_command,gate_mode,pending_gate_run_id,pending_gate_stage,updated_at)
SELECT project_id,issue_id,mode,stage,max_auto_repairs,preview_command,'standard',NULL,NULL,updated_at
FROM project_pipelines;

DROP TABLE project_pipelines;
ALTER TABLE project_pipelines_v14 RENAME TO project_pipelines;

CREATE TABLE IF NOT EXISTS stage_reviews (
  id TEXT PRIMARY KEY,
  project_id TEXT NOT NULL,
  issue_id TEXT NOT NULL,
  stage_id TEXT NOT NULL,
  target_kind TEXT NOT NULL,
  target_id TEXT NOT NULL,
  reviewer_role TEXT NOT NULL,
  reviewer_name TEXT NOT NULL,
  verdict TEXT NOT NULL,
  summary TEXT NOT NULL DEFAULT '',
  findings TEXT NOT NULL DEFAULT '[]',
  created_at TEXT NOT NULL DEFAULT CURRENT_TIMESTAMP
);

CREATE INDEX IF NOT EXISTS idx_stage_reviews_project_issue
  ON stage_reviews(project_id, issue_id, stage_id);

PRAGMA user_version = 14;
