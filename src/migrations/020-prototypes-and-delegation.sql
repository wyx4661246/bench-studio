-- Interactive Code-as-Prototype Storage for UI Designer & DM Delegation (v0.18)

CREATE TABLE IF NOT EXISTS ui_prototypes (
  id TEXT PRIMARY KEY,
  project_id TEXT,
  employee_id TEXT REFERENCES company_employees(id) ON DELETE SET NULL,
  theme_id TEXT NOT NULL DEFAULT 'dark-stage',
  title TEXT NOT NULL,
  summary TEXT NOT NULL DEFAULT '',
  html TEXT NOT NULL,
  created_at TEXT NOT NULL DEFAULT CURRENT_TIMESTAMP
) STRICT;

CREATE INDEX IF NOT EXISTS idx_ui_prototypes_project
  ON ui_prototypes(project_id, created_at DESC);

CREATE INDEX IF NOT EXISTS idx_ui_prototypes_employee
  ON ui_prototypes(employee_id, created_at DESC);

PRAGMA user_version = 20;
