CREATE TABLE company (
  id INTEGER PRIMARY KEY CHECK (id = 1), name TEXT NOT NULL, revision INTEGER NOT NULL
) STRICT;
INSERT INTO company VALUES (1, '我的工作室', 1);

CREATE TABLE company_roles (
  id TEXT NOT NULL, version INTEGER NOT NULL, title TEXT NOT NULL, instructions TEXT NOT NULL,
  adapter TEXT NOT NULL CHECK(adapter IN ('opencode','dsh')), model TEXT NOT NULL,
  skills TEXT NOT NULL CHECK(json_valid(skills)), PRIMARY KEY(id,version)
) STRICT;
INSERT INTO company_roles VALUES
  ('product',1,'产品经理','梳理用户旅程和已批准承诺，编制可供研发和测试使用的版本化方案。','opencode','anthropic/claude-sonnet-4-5','["kickoff","plan","review"]'),
  ('pm',1,'项目经理','根据依赖、人员和交付证据协调排期，将需要负责人决定的事项提交审批。','opencode','anthropic/claude-sonnet-4-5','["kickoff","review","retro"]'),
  ('engineering',1,'研发','在获准仓库和方案范围内实现功能，向测试交接提交和验收证据。','dsh','deepseek-chat','["engineering"]'),
  ('qa',1,'测试','从已批准承诺独立推演用户场景，核对方案和验收证据。','opencode','anthropic/claude-sonnet-4-5','["independent","review","acceptance"]'),
  ('ops',1,'运营','登记客诉及业务影响，汇总运营反馈和复盘行动。','opencode','anthropic/claude-sonnet-4-5','["retro"]');

CREATE TABLE company_employees (
  id TEXT PRIMARY KEY, name TEXT NOT NULL, role_id TEXT NOT NULL,
  concurrency INTEGER NOT NULL CHECK(concurrency BETWEEN 1 AND 8), revision INTEGER NOT NULL
) STRICT;
CREATE TABLE company_connections (
  role_id TEXT NOT NULL, adapter TEXT NOT NULL, executable TEXT NOT NULL, credential_env TEXT NOT NULL,
  version TEXT NOT NULL, probe TEXT NOT NULL CHECK(json_valid(probe)), PRIMARY KEY(role_id,adapter)
) STRICT;
CREATE TABLE company_bindings (
  project_id TEXT NOT NULL REFERENCES projects(id), role_id TEXT NOT NULL, adapter TEXT NOT NULL,
  local_role TEXT NOT NULL, local_executor TEXT NOT NULL,
  PRIMARY KEY(project_id,role_id,adapter), UNIQUE(project_id,local_role), UNIQUE(project_id,local_executor),
  FOREIGN KEY(project_id,local_executor) REFERENCES executors(project_id,id)
) STRICT;
CREATE TABLE company_assignments (
  project_id TEXT NOT NULL REFERENCES projects(id), employee_id TEXT NOT NULL REFERENCES company_employees(id),
  member_id TEXT NOT NULL, PRIMARY KEY(project_id,employee_id), UNIQUE(project_id,member_id),
  FOREIGN KEY(project_id,member_id) REFERENCES members(project_id,id)
) STRICT;
CREATE VIEW member_capacity AS
  WITH jobs AS (
    SELECT project_id,member_id FROM work_runs WHERE status IN ('queued','preparing','running','stopping','unknown')
    UNION ALL
    SELECT project_id,member_id FROM analysis_runs WHERE state IN ('queued','running','unknown')
  ), loads AS (
    SELECT j.project_id,j.member_id,a.employee_id FROM jobs j LEFT JOIN company_assignments a
      ON a.project_id=j.project_id AND a.member_id=j.member_id
  )
  SELECT m.project_id,m.id,coalesce(e.concurrency,m.concurrency) AS capacity,
    CASE WHEN e.id IS NULL THEN (SELECT count(*) FROM loads l WHERE l.project_id=m.project_id AND l.member_id=m.id)
    ELSE (SELECT count(*) FROM loads l WHERE l.employee_id=e.id) END AS used
  FROM members m LEFT JOIN company_assignments a ON a.project_id=m.project_id AND a.member_id=m.id
  LEFT JOIN company_employees e ON e.id=a.employee_id;

PRAGMA user_version = 5;
