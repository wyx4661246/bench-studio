-- Per-Employee Trust / Autonomy Levels, Tool Scope & Dedicated Knowledge Base (v0.20)

ALTER TABLE company_employees ADD COLUMN autonomy_level TEXT NOT NULL DEFAULT 'partner'
  CHECK (autonomy_level IN ('intern','partner','principal'));
ALTER TABLE company_employees ADD COLUMN allowed_mcp_ids TEXT NOT NULL DEFAULT '["*"]';
ALTER TABLE company_employees ADD COLUMN web_access INTEGER NOT NULL DEFAULT 1
  CHECK (web_access IN (0,1));

CREATE TABLE IF NOT EXISTS employee_knowledge (
  id TEXT PRIMARY KEY,
  employee_id TEXT NOT NULL REFERENCES company_employees(id) ON DELETE CASCADE,
  kind TEXT NOT NULL CHECK (kind IN ('playbook','reference','checklist','glossary')),
  title TEXT NOT NULL,
  content TEXT NOT NULL,
  enabled INTEGER NOT NULL DEFAULT 1 CHECK (enabled IN (0,1)),
  created_at TEXT NOT NULL DEFAULT CURRENT_TIMESTAMP
) STRICT;

CREATE INDEX IF NOT EXISTS idx_employee_knowledge_emp
  ON employee_knowledge(employee_id, enabled DESC, created_at DESC);

PRAGMA user_version = 22;
