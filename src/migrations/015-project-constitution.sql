-- Engineering Constitution & Structured PRD Support (v0.10)

ALTER TABLE project_pipelines ADD COLUMN constitution TEXT NOT NULL DEFAULT '';

PRAGMA user_version = 15;
