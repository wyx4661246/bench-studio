-- First-Class UI/UX Designer Preset Role & ui_design Analysis Kind (v0.14)

INSERT OR IGNORE INTO company_roles(id, version, title, instructions, adapter, model, skills) VALUES (
  'design',
  1,
  'UI 设计师',
  '基于产品方案与竞品调研产出视觉设计系统（色板/字号/组件规范）、页面跳转流程图、业务流程图与高可读性低保真原型，并在阶段评审中把关交互体验与防廉价 AI 味。',
  'opencode',
  'anthropic/claude-sonnet-4-5',
  '["ui_design","kickoff","review"]'
);

-- Inherit existing studio model binding from product role if configured
INSERT OR IGNORE INTO role_model_bindings(role_id, connection_id, model, thinking, tool_profile)
SELECT 'design', connection_id, model, thinking, 'readonly'
FROM role_model_bindings
WHERE role_id = 'product';

-- Expand analysis_runs CHECK(kind) to allow 'ui_design'
DROP VIEW IF EXISTS member_capacity;

CREATE TABLE analysis_runs_v16 (
  id TEXT PRIMARY KEY,
  project_id TEXT NOT NULL REFERENCES projects(id),
  member_id TEXT NOT NULL,
  kind TEXT NOT NULL CHECK (kind IN ('kickoff','plan','independent','review','engineering','acceptance','retro','rubric','quote','ui_design')),
  state TEXT NOT NULL CHECK (state IN ('queued','running','done','failed','unknown')),
  snapshot TEXT NOT NULL CHECK (json_valid(snapshot)),
  output TEXT NOT NULL DEFAULT '',
  detail TEXT NOT NULL DEFAULT '',
  child_pid INTEGER,
  created_at TEXT NOT NULL DEFAULT CURRENT_TIMESTAMP,
  tokens_used INTEGER NOT NULL DEFAULT 0,
  steps_count INTEGER NOT NULL DEFAULT 0,
  FOREIGN KEY(project_id, member_id) REFERENCES members(project_id, id)
) STRICT;

INSERT INTO analysis_runs_v16(id,project_id,member_id,kind,state,snapshot,output,detail,child_pid,created_at,tokens_used,steps_count)
SELECT id,project_id,member_id,kind,state,snapshot,output,detail,child_pid,created_at,tokens_used,steps_count
FROM analysis_runs;

DROP TABLE analysis_runs;
ALTER TABLE analysis_runs_v16 RENAME TO analysis_runs;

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

PRAGMA user_version = 16;
