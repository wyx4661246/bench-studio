CREATE TABLE chat_replies (
  message_id TEXT PRIMARY KEY,
  project_id TEXT REFERENCES projects(id),
  room TEXT NOT NULL,
  employee_id TEXT,
  member_id TEXT,
  name TEXT NOT NULL,
  model TEXT NOT NULL,
  state TEXT NOT NULL CHECK (state IN ('queued','running','done','failed')),
  snapshot TEXT NOT NULL,
  question TEXT NOT NULL,
  answer TEXT NOT NULL DEFAULT '',
  updated_at TEXT NOT NULL DEFAULT CURRENT_TIMESTAMP
) STRICT;
CREATE INDEX chat_reply_queue ON chat_replies(state);
CREATE INDEX chat_reply_context ON chat_replies(room);

DROP VIEW member_capacity;
CREATE VIEW member_capacity AS
  WITH jobs AS (
    SELECT project_id,member_id FROM work_runs WHERE status IN ('queued','preparing','running','stopping','unknown')
    UNION ALL
    SELECT project_id,member_id FROM analysis_runs WHERE state IN ('queued','running','unknown')
  ), loads AS (
    SELECT j.project_id,j.member_id,a.employee_id FROM jobs j LEFT JOIN company_assignments a
      ON a.project_id=j.project_id AND a.member_id=j.member_id
    UNION ALL SELECT project_id,member_id,employee_id FROM chat_replies WHERE state='running' 
  )
  SELECT m.project_id,m.id,coalesce(e.concurrency,m.concurrency) AS capacity,
    CASE WHEN e.id IS NULL THEN (SELECT count(*) FROM loads l WHERE l.project_id=m.project_id AND l.member_id=m.id)
    ELSE (SELECT count(*) FROM loads l WHERE l.employee_id=e.id) END AS used
  FROM members m LEFT JOIN company_assignments a ON a.project_id=m.project_id AND a.member_id=m.id
  LEFT JOIN company_employees e ON e.id=a.employee_id;

PRAGMA user_version = 8;
