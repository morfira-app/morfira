-- 058_workflow_run_step_node_id.sql
-- Stable graph node reference per workflow run step. So far workflow_run_step only carries the
-- step_index (a pure execution counter from walkGraph) — it is NOT stable across runs
-- (branches/diverging paths assign the same index to different nodes). For the
-- run×step matrix of the workflow-status element the stable graph node id (workflow.config
-- nodes[].id) is stored per step, so that the same step column lines up across all runs.
-- Nullable: old runs (before this migration) stay NULL and appear in the matrix as empty cells.

BEGIN;

ALTER TABLE app.workflow_run_step ADD COLUMN IF NOT EXISTS node_id text;

CREATE INDEX IF NOT EXISTS idx_workflow_run_step_run_node
  ON app.workflow_run_step (run_id, node_id);

COMMIT;
