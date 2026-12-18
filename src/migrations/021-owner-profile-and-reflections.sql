-- Shared Owner Profile (Global Preferences) & Implicit Reflection Status (v0.19)

CREATE TABLE IF NOT EXISTS owner_preferences (
  id TEXT PRIMARY KEY,
  category TEXT NOT NULL CHECK (category IN ('aesthetic','engineering','product','communication')),
  title TEXT NOT NULL,
  body TEXT NOT NULL,
  source TEXT NOT NULL DEFAULT 'manual',
  pinned INTEGER NOT NULL DEFAULT 1 CHECK (pinned IN (0,1)),
  created_at TEXT NOT NULL DEFAULT CURRENT_TIMESTAMP
) STRICT;

CREATE INDEX IF NOT EXISTS idx_owner_preferences_order
  ON owner_preferences(pinned DESC, created_at DESC);

ALTER TABLE employee_memories ADD COLUMN status TEXT NOT NULL DEFAULT 'active' CHECK (status IN ('active','suggested'));

PRAGMA user_version = 21;
