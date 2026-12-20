-- 258_lauf_fehler_teile.sql
-- A step error with structured parts (ADR 0440, correction round; same design as ADR 0438):
-- `error_info` holds the kind and parts of the own sentence and — separately — the message of the remote system.
-- Whoever shows a run to a non-admin omits the remote system and builds the sentence from the parts;
-- the separation hangs on this field, not on text patterns in `error`. Existing runs keep `NULL`
-- and are shown as before.

BEGIN;

ALTER TABLE app.application_action_run ADD COLUMN IF NOT EXISTS error_info jsonb;
ALTER TABLE app.application_action_run_step ADD COLUMN IF NOT EXISTS error_info jsonb;
ALTER TABLE app.workflow_run ADD COLUMN IF NOT EXISTS error_info jsonb;
ALTER TABLE app.workflow_run_step ADD COLUMN IF NOT EXISTS error_info jsonb;

COMMENT ON COLUMN app.workflow_run_step.error_info IS
  'Strukturierter Fehler (ADR 0440): { art, teile, gegenstelle? } — gegenstelle nur für Admins.';
COMMENT ON COLUMN app.workflow_run.error_info IS
  'Strukturierter Fehler des Laufs (ADR 0440), wie workflow_run_step.error_info.';
COMMENT ON COLUMN app.application_action_run_step.error_info IS
  'Strukturierter Fehler (ADR 0440): { art, teile, gegenstelle? } — gegenstelle nur für Admins.';
COMMENT ON COLUMN app.application_action_run.error_info IS
  'Strukturierter Fehler des Laufs (ADR 0440), wie application_action_run_step.error_info.';

COMMIT;
