CREATE TABLE IF NOT EXISTS project_infra_bindings (
  project_id TEXT NOT NULL,
  env_key TEXT NOT NULL,
  category TEXT NOT NULL CHECK(category IN ('database','cache','llm','storage','external_api')),
  label TEXT NOT NULL,
  target_engine TEXT NOT NULL DEFAULT '',
  required_in_prod INTEGER NOT NULL DEFAULT 1,
  provision_mode TEXT NOT NULL DEFAULT 'adapter_fallback' CHECK(provision_mode IN ('real_url','local_docker','adapter_fallback')),
  secret_ciphertext TEXT NOT NULL DEFAULT '',
  masked_preview TEXT NOT NULL DEFAULT '',
  probe_status TEXT NOT NULL DEFAULT 'fallback_active' CHECK(probe_status IN ('unprobed','reachable','unreachable','fallback_active')),
  probe_detail TEXT NOT NULL DEFAULT '',
  probed_at TEXT,
  updated_at TEXT NOT NULL DEFAULT CURRENT_TIMESTAMP,
  PRIMARY KEY (project_id, env_key)
);

PRAGMA user_version = 31;
