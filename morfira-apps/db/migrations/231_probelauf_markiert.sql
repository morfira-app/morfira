-- 231_probelauf_markiert.sql
-- A test run (dry run, R4) is marked as such (demo finding L4, U4; ADR 0386).
--
-- Test runs of the admin assistant (`dry_run_action`) and of the test run in the flow editor appear as
-- normal run rows in `application_action_run` — traceable, as it should be. They were counted,
-- however, like real runs: a test run that deliberately let a check fail
-- raised the error rate in monitoring and in the operations traffic light. The column separates the two; the
-- row itself stays (the run drilldown keeps reading it via its identifier).

BEGIN;

ALTER TABLE app.application_action_run
  ADD COLUMN IF NOT EXISTS dry_run boolean NOT NULL DEFAULT false;

COMMIT;
