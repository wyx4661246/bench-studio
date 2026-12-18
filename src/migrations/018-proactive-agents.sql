-- Proactive Person Agent Routines / Heartbeats (v0.16)

CREATE TABLE IF NOT EXISTS proactive_jobs (
  id TEXT PRIMARY KEY,
  employee_id TEXT NOT NULL REFERENCES company_employees(id) ON DELETE CASCADE,
  kind TEXT NOT NULL CHECK (kind IN ('studio_briefing','blocker_nudge','competitor_watch','custom_watch')),
  title TEXT NOT NULL,
  prompt TEXT NOT NULL,
  project_id TEXT,
  interval_minutes INTEGER NOT NULL DEFAULT 1440 CHECK (interval_minutes BETWEEN 5 AND 43200),
  enabled INTEGER NOT NULL DEFAULT 1 CHECK (enabled IN (0,1)),
  next_due INTEGER NOT NULL DEFAULT 0,
  last_run_at TEXT,
  last_status TEXT NOT NULL DEFAULT 'idle' CHECK (last_status IN ('idle','running','done','failed')),
  last_summary TEXT NOT NULL DEFAULT '',
  created_at TEXT NOT NULL DEFAULT CURRENT_TIMESTAMP
) STRICT;

CREATE INDEX IF NOT EXISTS idx_proactive_jobs_due
  ON proactive_jobs(enabled, last_status, next_due);

PRAGMA user_version = 18;
