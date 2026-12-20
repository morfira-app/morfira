-- 182 — Safety net also before “Tabelle leeren” (empty table) (ADR 0234).
--
-- Emptying is a data loss like deleting and replacing (ADR 0232): beforehand the table is stored as a
-- snapshot. The occasion gets a value of its own so that the trash can name it.

BEGIN;

ALTER TABLE app.application_record_snapshot
  DROP CONSTRAINT IF EXISTS application_record_snapshot_reason_check;
ALTER TABLE app.application_record_snapshot
  ADD CONSTRAINT application_record_snapshot_reason_check
  CHECK (reason IN ('drop', 'replace', 'schema_loss', 'truncate'));

COMMIT;
