-- Monitoring / observability (R8 — extension): the monitoring dashboard aggregates read-only over
-- the run/audit tables, filtered by time range (started_at/created_at) and partly app_id.
-- These indexes back exactly those filter/group paths (time window + per-app breakdown
-- + step-error joins). Purely additive, no schema change to existing tables.

BEGIN;

-- Time-window filter + per-app breakdown of the action runs.
CREATE INDEX IF NOT EXISTS idx_application_action_run_started
  ON app.application_action_run(started_at DESC);
CREATE INDEX IF NOT EXISTS idx_application_action_run_app_started
  ON app.application_action_run(app_id, started_at DESC);

-- Time-window filter of the (cross-app) workflow runs.
CREATE INDEX IF NOT EXISTS idx_workflow_run_started
  ON app.workflow_run(started_at DESC);

-- Step-error breakdown: only failed steps are aggregated (partial index).
CREATE INDEX IF NOT EXISTS idx_application_action_run_step_error
  ON app.application_action_run_step(step_type) WHERE status = 'error';
CREATE INDEX IF NOT EXISTS idx_workflow_run_step_error
  ON app.workflow_run_step(step_type) WHERE status = 'error';

COMMIT;
