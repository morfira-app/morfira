-- 023_workflow_approval.sql
-- Approval / waiting state for workflows (R12). An `approval` step
-- pauses the run (status 'waiting') and persists the traversal checkpoint; a resume
-- endpoint continues the run after the decision (approved/rejected).

ALTER TABLE app.workflow_run
  ADD COLUMN IF NOT EXISTS resume_state JSONB;
