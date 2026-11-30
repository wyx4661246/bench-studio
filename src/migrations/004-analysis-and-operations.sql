CREATE TABLE analysis_runs (
  id TEXT PRIMARY KEY, project_id TEXT NOT NULL REFERENCES projects(id),
  member_id TEXT NOT NULL, kind TEXT NOT NULL CHECK (kind IN ('kickoff','plan','independent','review','engineering','acceptance','retro','rubric','quote')),
  state TEXT NOT NULL CHECK (state IN ('queued','running','done','failed','unknown')),
  snapshot TEXT NOT NULL CHECK (json_valid(snapshot)),
  output TEXT NOT NULL DEFAULT '', detail TEXT NOT NULL DEFAULT '', child_pid INTEGER,
  created_at TEXT NOT NULL DEFAULT CURRENT_TIMESTAMP,
  FOREIGN KEY(project_id, member_id) REFERENCES members(project_id, id)
) STRICT;

CREATE TABLE operations_plans (
  project_id TEXT NOT NULL REFERENCES projects(id), id TEXT NOT NULL, title TEXT NOT NULL,
  interval_hours INTEGER NOT NULL CHECK (interval_hours BETWEEN 1 AND 2160),
  next_due INTEGER NOT NULL, enabled INTEGER NOT NULL CHECK (enabled IN (0,1)),
  PRIMARY KEY(project_id,id)
) STRICT;
CREATE TABLE feedback (
  project_id TEXT NOT NULL REFERENCES projects(id), source TEXT NOT NULL, external_id TEXT NOT NULL,
  issue_id TEXT NOT NULL REFERENCES issues(id), version TEXT NOT NULL,
  PRIMARY KEY(project_id,source,external_id)
) STRICT;
CREATE TABLE integration_checks (
  id TEXT PRIMARY KEY, project_id TEXT NOT NULL REFERENCES projects(id),
  manifest TEXT NOT NULL CHECK(json_valid(manifest)), command TEXT NOT NULL CHECK(json_valid(command)),
  state TEXT NOT NULL CHECK(state IN ('queued','running','passed','failed')),
  output TEXT NOT NULL DEFAULT '', UNIQUE(project_id,manifest,command)
) STRICT;
PRAGMA user_version = 4;
