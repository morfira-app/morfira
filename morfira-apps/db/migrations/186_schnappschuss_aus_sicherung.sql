-- 186 — Partial restore from a backup (ADR 0240).
--
-- A table from a nightly backup is not restored into a schema of its own,
-- but stored as a **snapshot** (spike V7): `pg_restore -f -` reads the one table without a
-- database connection, the rows end up as JSONB in the trash. Viewing, “als neue Tabelle
-- behalten” (keep as new table) and cleanup exist there already (ADR 0232); new are the comparison with today and
-- restoring selected rows. Two occasions are added — `backup` (state from a backup)
-- and `rows_restore` (the table before the restoring) — and the origin (`source`: the name of the
-- backup), so that the trash can say “Sicherung vom …” (backup from …).

BEGIN;

ALTER TABLE app.application_record_snapshot ADD COLUMN IF NOT EXISTS source text;

ALTER TABLE app.application_record_snapshot
  DROP CONSTRAINT IF EXISTS application_record_snapshot_reason_check;
ALTER TABLE app.application_record_snapshot
  ADD CONSTRAINT application_record_snapshot_reason_check
  CHECK (reason IN ('drop', 'replace', 'schema_loss', 'truncate', 'console', 'backup', 'rows_restore'));

COMMIT;
