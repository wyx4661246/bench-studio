-- v0.30 Structured Architecture Decisions (Language / Deploy / DB / Realtime / LLM / P13 Safety) + Impact Tracking
ALTER TABLE project_architecture_profiles ADD COLUMN arch_choices_json TEXT NOT NULL DEFAULT '{}';

PRAGMA user_version = 27;
