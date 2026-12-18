-- v0.40 Step-by-Step Stage Stop Flag (pause after every completed stage for live owner inspection)
ALTER TABLE project_pipelines ADD COLUMN pause_every_stage INTEGER NOT NULL DEFAULT 0;

PRAGMA user_version = 30;
