-- Migration 109: factory state of an app — the designated return path
--
-- An app is customized after delivery: the admin tailors the console to their house,
-- hides, rearranges. That is exactly what it is for. What was missing so far is the **return path**: there were
-- version snapshots (ADR 0027), but no designated state beneath them — only a list of
-- points in time, from which nobody can tell after months which one was “the original”.
--
-- The factory state is therefore not a new table root but a **marker** on exactly one
-- snapshot: `is_factory`. It arises when a delivery bundle is imported and does not change
-- afterwards. That it lives in the database and not as a file is a necessity,
-- not a preference: the repo's `bundles/` directories are **not** in the container image — a
-- file-based return path would point nowhere in bundle operation.
--
-- Exactly one per app: two “factory states” would be two truths, and the admin would have to guess.
BEGIN;

ALTER TABLE app.application_version
  ADD COLUMN IF NOT EXISTS is_factory BOOLEAN NOT NULL DEFAULT false;

CREATE UNIQUE INDEX IF NOT EXISTS uq_application_version_factory
  ON app.application_version (app_id) WHERE is_factory;

COMMENT ON COLUMN app.application_version.is_factory IS
  'Der Auslieferungsstand dieser App (ADR 0066). Genau einer je App; Ziel von "auf Werkszustand zurücksetzen".';

COMMIT;
