ALTER TABLE model_connections ADD COLUMN catalog TEXT NOT NULL DEFAULT '[]' CHECK (json_valid(catalog));
ALTER TABLE work_runs ADD COLUMN tokens_used INTEGER NOT NULL DEFAULT 0;
ALTER TABLE work_runs ADD COLUMN steps_count INTEGER NOT NULL DEFAULT 0;
ALTER TABLE analysis_runs ADD COLUMN tokens_used INTEGER NOT NULL DEFAULT 0;
ALTER TABLE analysis_runs ADD COLUMN steps_count INTEGER NOT NULL DEFAULT 0;

PRAGMA user_version = 10;
