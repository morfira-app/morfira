-- Migration 006: Action-Engine (Phase 8)
-- Generic, schema-driven action/command axis. An action is a
-- named, reusable step list of an app; steps live JSON-first inline
-- in `application_action.config` ({ steps: [...], timeoutMs? }). Runs + run steps
-- are persisted for audit/observability. Table names follow the hierarchy
-- (application → action → run → run_step).
BEGIN;

-- Action of an app (root of the action hierarchy under `application`).
CREATE TABLE IF NOT EXISTS app.application_action (
  id          SERIAL PRIMARY KEY,
  app_id      INTEGER NOT NULL REFERENCES app.application(id) ON DELETE CASCADE,
  name        VARCHAR(100) NOT NULL,
  description TEXT,
  config      JSONB NOT NULL DEFAULT '{"steps":[]}',
  is_active   BOOLEAN NOT NULL DEFAULT true,
  created_by  TEXT,
  created_at  TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  updated_at  TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  UNIQUE (app_id, name)
);

-- Run instance of an action.
CREATE TABLE IF NOT EXISTS app.application_action_run (
  id          SERIAL PRIMARY KEY,
  action_id   INTEGER NOT NULL REFERENCES app.application_action(id) ON DELETE CASCADE,
  app_id      INTEGER NOT NULL,
  status      VARCHAR(20) NOT NULL DEFAULT 'pending',  -- pending|running|success|error|aborted
  started_by  TEXT,
  result      JSONB,
  error       TEXT,
  started_at  TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  finished_at TIMESTAMPTZ
);

-- Result of a single step within a run.
CREATE TABLE IF NOT EXISTS app.application_action_run_step (
  id          SERIAL PRIMARY KEY,
  run_id      INTEGER NOT NULL REFERENCES app.application_action_run(id) ON DELETE CASCADE,
  step_index  INTEGER NOT NULL,
  step_type   VARCHAR(50) NOT NULL,
  status      VARCHAR(20) NOT NULL DEFAULT 'pending',  -- pending|success|error|skipped
  output      JSONB,
  error       TEXT,
  started_at  TIMESTAMPTZ,
  finished_at TIMESTAMPTZ
);

CREATE INDEX IF NOT EXISTS idx_application_action_app ON app.application_action(app_id);
CREATE INDEX IF NOT EXISTS idx_application_action_run_action ON app.application_action_run(action_id);
CREATE INDEX IF NOT EXISTS idx_application_action_run_step_run ON app.application_action_run_step(run_id);

-- ── config_schema: button gets the action `run_action` ─────────────────────────
-- Extend the selection list of the button action by `run_action`.
UPDATE app.config_schema
SET definition = '{"type":"select","label":"Aktion","group":"Verhalten","defaultValue":"navigate","options":[{"value":"navigate","label":"Navigation"},{"value":"reload_data","label":"Daten neu laden"},{"value":"emit_event","label":"Event senden"},{"value":"run_action","label":"Aktion ausführen"}]}'
WHERE scope = 'element.button' AND field_key = 'action.type';

-- New field: reference to the action to be executed.
INSERT INTO app.config_schema (scope, field_key, definition, sort_order) VALUES
('element.button', 'action.actionId', '{"type":"number","label":"Aktion","group":"Verhalten","dependsOn":{"field":"action.type","value":"run_action"},"helpText":"ID der auszuführenden Aktion"}', 45)
ON CONFLICT (scope, field_key) DO UPDATE SET definition = EXCLUDED.definition, sort_order = EXCLUDED.sort_order;

COMMIT;
