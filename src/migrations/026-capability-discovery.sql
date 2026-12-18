-- v0.28 5D Domain Capability Discovery Blueprint + Scope Checklist + Coverage Gate
CREATE TABLE IF NOT EXISTS project_capabilities (
  id TEXT PRIMARY KEY,
  project_id TEXT NOT NULL REFERENCES projects(id) ON DELETE CASCADE,
  code TEXT NOT NULL,
  portal TEXT NOT NULL DEFAULT 'frontend' CHECK(portal IN ('frontend','workbench','admin','platform')),
  dimension TEXT NOT NULL DEFAULT 'core' CHECK(dimension IN ('core','input','action_modal','feedback_lifecycle','edge_governance')),
  title TEXT NOT NULL,
  description TEXT NOT NULL DEFAULT '',
  risk_level TEXT NOT NULL DEFAULT 'L0' CHECK(risk_level IN ('L0','L1','L2')),
  ui_mode TEXT NOT NULL DEFAULT 'inline' CHECK(ui_mode IN ('inline','drawer','modal','page')),
  tier TEXT NOT NULL DEFAULT 'v1_must' CHECK(tier IN ('v1_must','v1_nice','v2','cut')),
  source TEXT NOT NULL DEFAULT '',
  created_at TEXT NOT NULL DEFAULT CURRENT_TIMESTAMP,
  updated_at TEXT NOT NULL DEFAULT CURRENT_TIMESTAMP
) STRICT;

CREATE INDEX IF NOT EXISTS idx_project_capabilities_proj ON project_capabilities(project_id, portal, dimension, code);

CREATE TABLE IF NOT EXISTS capability_discovery_runs (
  id TEXT PRIMARY KEY,
  project_id TEXT NOT NULL REFERENCES projects(id) ON DELETE CASCADE,
  issue_id TEXT NOT NULL,
  focus TEXT NOT NULL DEFAULT '',
  state TEXT NOT NULL CHECK(state IN ('queued','running','done','failed')),
  added_count INTEGER NOT NULL DEFAULT 0,
  summary TEXT NOT NULL DEFAULT '',
  created_at TEXT NOT NULL DEFAULT CURRENT_TIMESTAMP,
  updated_at TEXT NOT NULL DEFAULT CURRENT_TIMESTAMP
) STRICT;

CREATE INDEX IF NOT EXISTS idx_cap_discovery_proj ON capability_discovery_runs(project_id, created_at DESC);

PRAGMA user_version = 26;
