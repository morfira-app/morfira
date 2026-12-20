-- 057_application_version.sql
-- App-wide versioning: a snapshot of the ENTIRE app state saved manually by the admin
-- (the export bundle — pages/elements/actions/reports/connectors/variables/record schemas) with
-- a short text (title) and a detailed description (description). Restore sets the app content
-- back to this state; app working data (records) and the version history itself are
-- kept. Unlike application_action_version & co. (a single config object) this table
-- versions the whole app — hence the root child application_version (not <object>_version).
-- Follows the table naming hierarchy (application_<child>); FK cascades when the app is deleted.

BEGIN;

CREATE TABLE IF NOT EXISTS app.application_version (
  id          SERIAL PRIMARY KEY,
  app_id      INTEGER NOT NULL REFERENCES app.application(id) ON DELETE CASCADE,
  version     INTEGER NOT NULL,                  -- consecutive per app
  title       TEXT NOT NULL,                     -- short text (change note)
  description TEXT,                              -- detailed description (long text)
  snapshot    JSONB NOT NULL,                    -- complete export bundle (AppBundle)
  created_by  TEXT NOT NULL,
  created_at  TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  UNIQUE (app_id, version)
);

CREATE INDEX IF NOT EXISTS idx_application_version_app
  ON app.application_version (app_id, version DESC);

COMMIT;
