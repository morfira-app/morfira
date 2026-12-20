-- 185 — Safety net also before writing in the console (ADR 0238).
--
-- An action query from the console (`UPDATE`/`DELETE`, also `INSERT … ON CONFLICT DO UPDATE`) can
-- overwrite values or remove rows like an emptying (ADR 0234): beforehand the table is stored as a
-- snapshot. The occasion gets a value of its own so that the trash can name it.

BEGIN;

ALTER TABLE app.application_record_snapshot
  DROP CONSTRAINT IF EXISTS application_record_snapshot_reason_check;
ALTER TABLE app.application_record_snapshot
  ADD CONSTRAINT application_record_snapshot_reason_check
  CHECK (reason IN ('drop', 'replace', 'schema_loss', 'truncate', 'console'));

COMMIT;
