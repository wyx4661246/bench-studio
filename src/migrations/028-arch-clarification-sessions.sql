-- v0.31 Generic Dynamic Architecture Clarification Sessions + Data-Driven Master Architecture Flow JSON
CREATE TABLE IF NOT EXISTS arch_clarifications (
  id TEXT PRIMARY KEY,
  project_id TEXT NOT NULL REFERENCES projects(id) ON DELETE CASCADE,
  issue_id TEXT NOT NULL,
  focus TEXT NOT NULL DEFAULT '',
  state TEXT NOT NULL CHECK(state IN ('queued','running','awaiting_user','confirmed','failed')),
  questions_json TEXT NOT NULL DEFAULT '[]',
  master_flow_json TEXT NOT NULL DEFAULT '{}',
  answers_json TEXT NOT NULL DEFAULT '{}',
  confirmed_facts_json TEXT NOT NULL DEFAULT '[]',
  custom_notes TEXT NOT NULL DEFAULT '',
  created_at TEXT NOT NULL DEFAULT CURRENT_TIMESTAMP,
  updated_at TEXT NOT NULL DEFAULT CURRENT_TIMESTAMP
) STRICT;

CREATE INDEX IF NOT EXISTS idx_arch_clarif_proj ON arch_clarifications(project_id, created_at DESC);

PRAGMA user_version = 28;
