-- Migration 107: cross-cutting (global) connections — `app_id IS NULL` means “belongs to no app”.
--
-- So far every connection was strictly app-scoped: the same foreign database, the same REST API and
-- the same secret had to be maintained anew in every app — including every rotation of the
-- password. Instead of a second table family (`shared_*`, which would have duplicated forms, routes and the
-- resolution path) the existing column gets a second meaning:
--   app_id = <id>  →  belongs to exactly this app (as before, CASCADE when the app is deleted)
--   app_id IS NULL →  global, applies to all apps and survives the deletion of any app
-- The FK stays unchanged `ON DELETE CASCADE` — the cascade rule still applies to everything that
-- actually belongs to an app.
--
-- Name uniqueness: `UNIQUE (app_id, name)` does NOT apply to global rows, because Postgres
-- treats two NULLs as distinct — without the partial index any number of
-- global connectors of the same name could be created (and the name remap of the app transfer, ADR 0017,
-- would become ambiguous). Hence one additional UNIQUE index on `WHERE app_id IS NULL` per table.
BEGIN;

-- (1) SQL connectors (ADR 0021)
ALTER TABLE app.application_connector ALTER COLUMN app_id DROP NOT NULL;
CREATE UNIQUE INDEX IF NOT EXISTS uq_application_connector_global_name
  ON app.application_connector (name) WHERE app_id IS NULL;

-- (2) HTTP connectors (ADR 0039)
ALTER TABLE app.application_http_connector ALTER COLUMN app_id DROP NOT NULL;
CREATE UNIQUE INDEX IF NOT EXISTS uq_application_http_connector_global_name
  ON app.application_http_connector (name) WHERE app_id IS NULL;

-- (3) Secrets (ADR 0022) — without them a global connection would be unusable: its
--     `db:<key>` reference is resolved app-scoped and would point nowhere for every app.
ALTER TABLE app.application_secret ALTER COLUMN app_id DROP NOT NULL;
CREATE UNIQUE INDEX IF NOT EXISTS uq_application_secret_global_key
  ON app.application_secret (key) WHERE app_id IS NULL;

COMMIT;
