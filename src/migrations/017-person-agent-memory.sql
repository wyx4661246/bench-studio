-- Person Agent Persona, Specialty & Cross-Project Individual Memory (v0.15)

ALTER TABLE company_employees ADD COLUMN persona TEXT NOT NULL DEFAULT '';
ALTER TABLE company_employees ADD COLUMN specialty TEXT NOT NULL DEFAULT '';

CREATE TABLE IF NOT EXISTS employee_memories (
  id TEXT PRIMARY KEY,
  employee_id TEXT NOT NULL REFERENCES company_employees(id) ON DELETE CASCADE,
  kind TEXT NOT NULL CHECK (kind IN ('preference','lesson','skill','style')),
  title TEXT NOT NULL,
  body TEXT NOT NULL,
  source_project_id TEXT,
  pinned INTEGER NOT NULL DEFAULT 0 CHECK (pinned IN (0,1)),
  created_at TEXT NOT NULL DEFAULT CURRENT_TIMESTAMP
) STRICT;

CREATE INDEX IF NOT EXISTS idx_employee_memories_emp
  ON employee_memories(employee_id, pinned DESC, created_at DESC);

PRAGMA user_version = 17;
