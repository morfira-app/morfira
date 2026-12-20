-- 181 — Safety net: snapshot of a table before every data loss (ADR 0232).
--
-- Before “Tabelle löschen” (delete table), a “Ersetzen” (replace) import from Administration and a
-- lossy structure change, the service stores the whole table here — in the **same** transaction as
-- the change, so that there is no loss without a snapshot. As JSONB rows instead of a table copy
-- (spike V2, 100,000 rows: 2.5 s, 41 MB, restore without deviation): the “Ersetzen” import runs
-- as the runtime role, which may not create tables — a platform table it can reach in its own
-- transaction. The snapshot carries its schema itself; it survives every later change.
--
-- Retention: `expires_at` from `instance_setting` `db_snapshot.keepDays` (default 14). With the app
-- its snapshots disappear too (CASCADE like every app-scoped table).

BEGIN;

CREATE TABLE IF NOT EXISTS app.application_record_snapshot (
  id          bigserial PRIMARY KEY,
  app_id      integer NOT NULL REFERENCES app.application(id) ON DELETE CASCADE,
  collection  text NOT NULL,
  reason      text NOT NULL CHECK (reason IN ('drop', 'replace', 'schema_loss')),
  -- The schema of the table at the time of the snapshot: { fields, keyField? }.
  schema      jsonb NOT NULL,
  row_count   integer NOT NULL DEFAULT 0,
  created_by  text,
  created_at  timestamptz NOT NULL DEFAULT now(),
  expires_at  timestamptz NOT NULL
);

CREATE INDEX IF NOT EXISTS application_record_snapshot_app_idx
  ON app.application_record_snapshot (app_id, created_at DESC);
CREATE INDEX IF NOT EXISTS application_record_snapshot_expires_idx
  ON app.application_record_snapshot (expires_at);

CREATE TABLE IF NOT EXISTS app.application_record_snapshot_row (
  snapshot_id bigint NOT NULL REFERENCES app.application_record_snapshot(id) ON DELETE CASCADE,
  record_key  text NOT NULL,
  -- The whole row as `to_jsonb(t)`, administration columns included.
  data        jsonb NOT NULL
);

CREATE INDEX IF NOT EXISTS application_record_snapshot_row_snapshot_idx
  ON app.application_record_snapshot_row (snapshot_id);

COMMIT;
