CREATE TABLE studio_links (
  id TEXT PRIMARY KEY,
  initial_name TEXT NOT NULL
) STRICT;

CREATE TABLE office_messages (
  id TEXT PRIMARY KEY,
  employee_id TEXT REFERENCES company_employees(id),
  body TEXT NOT NULL,
  created_at TEXT NOT NULL DEFAULT CURRENT_TIMESTAMP
) STRICT;
CREATE INDEX office_message_room ON office_messages(employee_id,created_at);
PRAGMA user_version = 7;
