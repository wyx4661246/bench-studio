CREATE TABLE IF NOT EXISTS project_waves (
  project_id TEXT NOT NULL,
  issue_id TEXT NOT NULL,
  wave_number INTEGER NOT NULL CHECK(wave_number >= 1 AND wave_number <= 10),
  title TEXT NOT NULL,
  theme TEXT NOT NULL DEFAULT '',
  status TEXT NOT NULL DEFAULT 'planned' CHECK(status IN ('planned','building','released')),
  capability_codes_json TEXT NOT NULL DEFAULT '[]',
  feature_specs_json TEXT NOT NULL DEFAULT '[]',
  baseline_commit TEXT NOT NULL DEFAULT '',
  released_commit TEXT NOT NULL DEFAULT '',
  locked_test_files_json TEXT NOT NULL DEFAULT '[]',
  updated_at TEXT NOT NULL DEFAULT CURRENT_TIMESTAMP,
  PRIMARY KEY (project_id, issue_id, wave_number)
);

CREATE TABLE IF NOT EXISTS project_reference_blueprints (
  project_id TEXT PRIMARY KEY,
  repo_name TEXT NOT NULL,
  repo_path TEXT NOT NULL,
  complexity_tier TEXT NOT NULL,
  complexity_score INTEGER NOT NULL DEFAULT 0,
  blueprint_json TEXT NOT NULL DEFAULT '{}',
  updated_at TEXT NOT NULL DEFAULT CURRENT_TIMESTAMP
);

PRAGMA user_version = 32;
