-- Scale Profile, Dynamic Domain Specialists & Red-Team Architecture Review Sessions (v0.22)

CREATE TABLE IF NOT EXISTS project_architecture_profiles (
  project_id TEXT PRIMARY KEY REFERENCES projects(id) ON DELETE CASCADE,
  scale_tier TEXT NOT NULL DEFAULT 'growth' CHECK (scale_tier IN ('mvp','growth','enterprise')),
  qps_hint TEXT NOT NULL DEFAULT '',
  deploy_mode TEXT NOT NULL DEFAULT 'saas' CHECK (deploy_mode IN ('saas','self_hosted','hybrid')),
  specialists TEXT NOT NULL DEFAULT '[]',
  adr_summary TEXT NOT NULL DEFAULT '',
  updated_at TEXT NOT NULL DEFAULT CURRENT_TIMESTAMP
) STRICT;

CREATE TABLE IF NOT EXISTS red_team_sessions (
  id TEXT PRIMARY KEY,
  project_id TEXT NOT NULL REFERENCES projects(id) ON DELETE CASCADE,
  target_kind TEXT NOT NULL DEFAULT 'architecture' CHECK (target_kind IN ('prd','architecture','full')),
  scale_tier TEXT NOT NULL DEFAULT 'growth' CHECK (scale_tier IN ('mvp','growth','enterprise')),
  specialists_json TEXT NOT NULL DEFAULT '[]',
  focus TEXT NOT NULL DEFAULT '',
  state TEXT NOT NULL DEFAULT 'queued' CHECK (state IN ('queued','running','done','failed')),
  findings_json TEXT NOT NULL DEFAULT '[]',
  attack_summary TEXT NOT NULL DEFAULT '',
  adr_response TEXT NOT NULL DEFAULT '',
  created_at TEXT NOT NULL DEFAULT CURRENT_TIMESTAMP,
  updated_at TEXT NOT NULL DEFAULT CURRENT_TIMESTAMP
) STRICT;

CREATE INDEX IF NOT EXISTS idx_red_team_project_state
  ON red_team_sessions(project_id, state, created_at DESC);

PRAGMA user_version = 23;
