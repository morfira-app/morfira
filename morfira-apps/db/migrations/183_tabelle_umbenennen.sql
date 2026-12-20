-- 183 — Rename table: the mapping old → new (ADR 0235).
--
-- Versions and factory state carry the name the table had at the time — they are history and
-- stay unchanged (E5b-1). Whoever rolls back such a version would otherwise get a second, empty
-- table under the old name, and all pages would point to it. That is why renaming records here
-- what it did; the rollback translates the bundle with it in the order of the renames
-- (also chains a → b → c and swaps a ↔ b via an intermediate name). With the app its
-- mappings disappear (CASCADE like every app-scoped table).

BEGIN;

CREATE TABLE IF NOT EXISTS app.application_collection_rename (
  id          bigserial PRIMARY KEY,
  app_id      integer NOT NULL REFERENCES app.application(id) ON DELETE CASCADE,
  old_name    text NOT NULL,
  new_name    text NOT NULL,
  renamed_by  text,
  renamed_at  timestamptz NOT NULL DEFAULT now()
);

CREATE INDEX IF NOT EXISTS application_collection_rename_app_idx
  ON app.application_collection_rename (app_id, id);

COMMIT;
