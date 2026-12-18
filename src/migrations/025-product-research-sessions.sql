-- v0.27 Stage 0 Product Context & AI Market/Competitor Research Sessions
CREATE TABLE IF NOT EXISTS product_research_sessions (
  id TEXT PRIMARY KEY,
  project_id TEXT NOT NULL REFERENCES projects(id) ON DELETE CASCADE,
  issue_id TEXT NOT NULL,
  focus TEXT NOT NULL DEFAULT '',
  state TEXT NOT NULL CHECK(state IN ('queued','running','done','failed')),
  summary TEXT NOT NULL DEFAULT '',
  report_markdown TEXT NOT NULL DEFAULT '',
  competitors_json TEXT NOT NULL DEFAULT '[]',
  gaps_json TEXT NOT NULL DEFAULT '[]',
  source_id TEXT NOT NULL DEFAULT '',
  created_at TEXT NOT NULL DEFAULT CURRENT_TIMESTAMP,
  updated_at TEXT NOT NULL DEFAULT CURRENT_TIMESTAMP
) STRICT;

CREATE INDEX IF NOT EXISTS idx_product_research_project ON product_research_sessions(project_id, created_at DESC);

PRAGMA user_version = 25;
