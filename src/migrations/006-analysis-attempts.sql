CREATE TABLE analysis_attempts (
  run_id TEXT NOT NULL REFERENCES analysis_runs(id),
  attempt INTEGER NOT NULL CHECK(attempt BETWEEN 1 AND 2),
  prompt_digest TEXT NOT NULL,
  outcome TEXT NOT NULL CHECK(outcome IN ('running','correct','accepted','clarify','exhausted','failed','unknown')),
  detail TEXT NOT NULL DEFAULT '',
  PRIMARY KEY(run_id,attempt)
) STRICT;
CREATE TABLE analysis_followups (
  parent_id TEXT PRIMARY KEY REFERENCES analysis_runs(id),
  child_id TEXT NOT NULL UNIQUE REFERENCES analysis_runs(id),
  answer TEXT NOT NULL
) STRICT;
PRAGMA user_version = 6;
