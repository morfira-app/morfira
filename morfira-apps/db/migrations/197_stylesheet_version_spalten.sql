-- 197_stylesheet_version_spalten.sql
-- Stylesheets could not be saved: migration 129 created `application_stylesheet_version` with
-- the column `config` and without `comment`. The table is written and read, however, via the
-- shared version helper (`config-versioning.ts`, convention from migration 024: `snapshot`,
-- `comment`) — every save aborted with “column snapshot does not exist” (HTTP 500).
-- Found while renaming an app (ADR 0269), which re-translates the stylesheets. Idempotent: a
-- database that is already right stays as it is.

BEGIN;

DO $$
BEGIN
  IF EXISTS (SELECT 1 FROM information_schema.columns
              WHERE table_schema = 'app' AND table_name = 'application_stylesheet_version'
                AND column_name = 'config')
     AND NOT EXISTS (SELECT 1 FROM information_schema.columns
              WHERE table_schema = 'app' AND table_name = 'application_stylesheet_version'
                AND column_name = 'snapshot') THEN
    ALTER TABLE app.application_stylesheet_version RENAME COLUMN config TO snapshot;
  END IF;
END $$;

ALTER TABLE app.application_stylesheet_version ADD COLUMN IF NOT EXISTS comment TEXT;

COMMIT;
