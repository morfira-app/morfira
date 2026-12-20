-- 250_lauf_behaelt_seine_fassung.sql
-- A waiting run keeps the version with which it paused (ADR 0418).
--
-- Until here a run resumed after the decision with the **current** version (ADR 0019).
-- ADR 0309 caught the case that the wait point disappeared, but not that the steps changed
-- afterward: whoever sent an invoice for approval on Monday and rebuilt the workflow on Tuesday
-- got the new processing for the old invoice on Wednesday. Now the run records on its
-- first pause the version it works with, and resumes with it. Runs that never
-- wait do not need that and store nothing.

BEGIN;

ALTER TABLE app.workflow_run ADD COLUMN IF NOT EXISTS config jsonb;

COMMENT ON COLUMN app.workflow_run.config IS
  'Fassung des Workflows, mit der der Lauf beim ersten Pausieren arbeitete — Fortsetzen nimmt sie (ADR 0418).';

COMMIT;
