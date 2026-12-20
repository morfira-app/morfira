-- Migration 018: App variables (persistent `app` scope)
-- Admin-maintainable constants per app, usable as `${app.KEY}` in every SQL data source and
-- every text token. Closes the gap to the transient `vars` scope (action/workflow): `app`
-- is persistent + app-scoped. JSON-first is
-- preserved — the value is a plain string (cannot itself resolve tokens recursively).
-- Table name follows the hierarchy (application → variable).
BEGIN;

CREATE TABLE IF NOT EXISTS app.application_variable (
  id          SERIAL PRIMARY KEY,
  app_id      INTEGER NOT NULL REFERENCES app.application(id) ON DELETE CASCADE,
  key         VARCHAR(100) NOT NULL,            -- UPPER_SNAKE, referenced as ${app.KEY}
  value       TEXT NOT NULL DEFAULT '',
  description TEXT,
  sort_order  INTEGER NOT NULL DEFAULT 0,
  created_by  TEXT,
  created_at  TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  updated_at  TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  UNIQUE (app_id, key)
);

CREATE INDEX IF NOT EXISTS idx_application_variable_app ON app.application_variable(app_id);

COMMIT;
