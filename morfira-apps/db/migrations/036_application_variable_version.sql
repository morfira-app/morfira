-- G4 (follow-up item): versioning for persistent app variables (${app.KEY}).
-- Closes the last gap of the unified config versioning: like pages/actions/
-- reports/workflows, every full-replace save of the variables writes a snapshot in
-- the same transaction; restore brings back an earlier set of variables and
-- itself writes a new snapshot. Unlike the other *_version tables
-- the “parent” here is the app itself (app_id) — the snapshot holds the whole set of variables
-- ({ variables: [{ key, value, description }] }). Versions do NOT travel in the export bundle.

CREATE TABLE IF NOT EXISTS app.application_variable_version (
  id          SERIAL PRIMARY KEY,
  app_id      INTEGER NOT NULL REFERENCES app.application(id) ON DELETE CASCADE,
  version     INTEGER NOT NULL,
  snapshot    JSONB NOT NULL,
  created_by  TEXT NOT NULL,
  created_at  TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  comment     TEXT,
  UNIQUE (app_id, version)
);
CREATE INDEX IF NOT EXISTS idx_application_variable_version_app
  ON app.application_variable_version(app_id);
