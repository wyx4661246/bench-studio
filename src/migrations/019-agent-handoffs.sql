-- Visible Agent-to-Agent Group Handoffs & Review Alignment (v0.17)

CREATE TABLE IF NOT EXISTS team_handoffs (
  id TEXT PRIMARY KEY,
  project_id TEXT NOT NULL REFERENCES projects(id),
  kind TEXT NOT NULL CHECK (kind IN ('review_align','chat_handoff')),
  from_member_id TEXT,
  to_member_id TEXT NOT NULL,
  proposal_id TEXT,
  parent_message_id TEXT,
  depth INTEGER NOT NULL DEFAULT 1 CHECK (depth BETWEEN 1 AND 2),
  auto_revise INTEGER NOT NULL DEFAULT 0 CHECK (auto_revise IN (0,1)),
  prompt TEXT NOT NULL,
  status TEXT NOT NULL DEFAULT 'queued' CHECK (status IN ('queued','running','done','failed')),
  result_message_id TEXT,
  detail TEXT NOT NULL DEFAULT '',
  created_at TEXT NOT NULL DEFAULT CURRENT_TIMESTAMP
) STRICT;

CREATE INDEX IF NOT EXISTS idx_team_handoffs_queue
  ON team_handoffs(status, created_at);

CREATE INDEX IF NOT EXISTS idx_team_handoffs_proposal
  ON team_handoffs(project_id, proposal_id, kind);

PRAGMA user_version = 19;
