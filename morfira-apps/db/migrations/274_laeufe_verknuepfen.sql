-- 274_laeufe_verknuepfen.sql
-- Linking runs: every run has an identifier, its AI calls count toward it (ADR 0466, Core ADR-074).
--
-- Runs used to carry the identifier (`request_id`, ADR 0144) only when an HTTP request started them.
-- Since ADR 0466 every run gets one — schedule, event outside a request, periodic poll, resuming a
-- run from before. The column has existed since migration 138; all that is added here is what
-- `ai_usage` needs to answer the question “what did this run consume in AI, and did any of it go to
-- the Core?” without guessing:
--
--   `workflow_run_id`  the workflow run in which the call happened — also from an action that the
--                      workflow calls (context `runInWorkflowLauf`, like the record history W3).
--   `action_run_id`    the action run in which the call happened.
--   `an_core`          the call went to the connection to the Core (`istCoreVerbindung`) — the
--                      identifier traveled with it, so the Core finds it in traces and agent runs.
--                      Only then does “Läufe” (runs) offer the jump into the Core (no dead jump).
--
-- The identifier alone would not do: one request often starts several runs (the action and the
-- workflow on its `action:completed`), and both would then carry the same costs.
--
-- Purely additive, nullable or with a default: an older backend keeps writing without knowing the
-- columns; existing rows belong to no run (not recorded before) and did not demonstrably go to
-- the Core.

BEGIN;

ALTER TABLE app.ai_usage ADD COLUMN IF NOT EXISTS workflow_run_id INTEGER
  REFERENCES app.workflow_run(id) ON DELETE SET NULL;
ALTER TABLE app.ai_usage ADD COLUMN IF NOT EXISTS action_run_id INTEGER
  REFERENCES app.application_action_run(id) ON DELETE SET NULL;
ALTER TABLE app.ai_usage ADD COLUMN IF NOT EXISTS an_core BOOLEAN NOT NULL DEFAULT false;

-- Reading is per run (drilldown) — and when a run is deleted (retention) via the
-- foreign keys. One lean partial index each.
CREATE INDEX IF NOT EXISTS idx_ai_usage_workflow_run ON app.ai_usage(workflow_run_id)
  WHERE workflow_run_id IS NOT NULL;
CREATE INDEX IF NOT EXISTS idx_ai_usage_action_run ON app.ai_usage(action_run_id)
  WHERE action_run_id IS NOT NULL;

COMMENT ON COLUMN app.ai_usage.workflow_run_id IS
  'Der Workflow-Lauf, in dem der Aufruf geschah (auch über eine Aktion, die er aufruft) — ADR 0466.';
COMMENT ON COLUMN app.ai_usage.action_run_id IS
  'Der Aktionslauf, in dem der Aufruf geschah — ADR 0466.';
COMMENT ON COLUMN app.ai_usage.an_core IS
  'Der Aufruf ging an die Verbindung zum Core (forwardEndUser) und trug die Kennung des Laufs — '
  'der Core findet ihn über request_id (ADR 0466, Core ADR-074).';

COMMIT;
