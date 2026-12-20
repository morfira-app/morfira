-- Migration 086: node_id in the action step log (test-run overlay, ADR 0055)
--
-- The flow editor gets a test run with a run overlay: step results are mapped onto the
-- graph nodes. `workflow_run_step` already carries the node ID — the action counterpart
-- follows (the engine writes it from now on on every run; old runs stay NULL and
-- simply appear in the overlay without a mapping).

BEGIN;

ALTER TABLE app.application_action_run_step
  ADD COLUMN IF NOT EXISTS node_id TEXT;

COMMIT;
