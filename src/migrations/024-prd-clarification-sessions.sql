-- v0.26 Gate 0 Pre-PRD Multi-Dimensional Interactive Clarification Sessions
CREATE TABLE IF NOT EXISTS prd_clarifications (
  id TEXT PRIMARY KEY,
  project_id TEXT NOT NULL REFERENCES projects(id) ON DELETE CASCADE,
  issue_id TEXT NOT NULL,
  state TEXT NOT NULL CHECK(state IN ('queued','running','awaiting_user','confirmed','failed')),
  analysis_summary TEXT NOT NULL DEFAULT '',
  questions_json TEXT NOT NULL DEFAULT '[]',
  answers_json TEXT NOT NULL DEFAULT '{}',
  custom_notes TEXT NOT NULL DEFAULT '',
  confirmed_facts_json TEXT NOT NULL DEFAULT '[]',
  created_at TEXT NOT NULL DEFAULT CURRENT_TIMESTAMP,
  updated_at TEXT NOT NULL DEFAULT CURRENT_TIMESTAMP
) STRICT;

CREATE INDEX IF NOT EXISTS idx_prd_clarifications_project ON prd_clarifications(project_id, created_at DESC);

PRAGMA user_version = 24;
