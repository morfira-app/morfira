-- Migration 053: instance-wide runtime settings (key-value)
-- A flat, cross-app KV table for instance-wide settings that are **changeable at runtime**
-- (maintainable by admin/frontend) — the counterpart to the env-bound `config.ts` (which only holds values needed
-- before the DB connection). First user: `ai.default_model` — the default AI model
-- that apps choose from Core's model registry (instead of the hard-wired `AI_MODEL` env). Single tenant:
-- one process ⇒ unique instance-wide. Flat table without `application_` prefix (no app parent).
BEGIN;

CREATE TABLE IF NOT EXISTS app.instance_setting (
  key        VARCHAR(120) PRIMARY KEY,   -- e.g. 'ai.default_model'
  value      TEXT NOT NULL,
  updated_by TEXT,
  updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

COMMIT;
