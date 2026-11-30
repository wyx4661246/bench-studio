CREATE TABLE projects (
  id TEXT PRIMARY KEY,
  name TEXT NOT NULL CHECK (length(trim(name)) > 0),
  root_directory TEXT,
  source_directories TEXT CHECK (source_directories IS NULL OR json_valid(source_directories)),
  revision INTEGER NOT NULL CHECK (revision > 0)
) STRICT;

CREATE TABLE repos (
  project_id TEXT NOT NULL REFERENCES projects(id),
  id TEXT NOT NULL,
  directory TEXT NOT NULL,
  git_common_directory TEXT NOT NULL,
  baseline_branch TEXT NOT NULL,
  baseline_commit TEXT NOT NULL,
  revision INTEGER NOT NULL CHECK (revision > 0),
  PRIMARY KEY (project_id, id),
  UNIQUE (project_id, git_common_directory)
) STRICT;

ALTER TABLE issues ADD COLUMN project_id TEXT REFERENCES projects(id);

INSERT INTO projects(id, name, revision)
SELECT 'legacy-default', 'Default project', 1
WHERE EXISTS (SELECT 1 FROM issues);

UPDATE issues SET project_id = 'legacy-default';
CREATE INDEX issues_by_project ON issues(project_id);

PRAGMA user_version = 2;
