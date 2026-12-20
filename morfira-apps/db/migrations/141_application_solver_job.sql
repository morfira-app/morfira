-- 141_application_solver_job.sql
-- The job register of the solver (ADR 0151).
--
-- Until now the solver computed in-process and was done in milliseconds; a register would have been
-- a third log location next to `workflow_run` and the page trail (as justified in
-- ADR 0148). With the solver SERVICE this changes: a run leaves the process, takes minutes
-- and must be able to report back later. For that a place is needed that knows WHICH
-- workflow is waiting for WHICH result — and a secret with which the callback identifies itself.
--
-- `callback_token` is the core: the existing wait point (R12) is triggered by a logged-in
-- human (`req.auth.username`). A service has no user. Instead of inventing one for it,
-- every job gets a one-time secret that can only resume this one run.
-- What is stored is the SHA-256 fingerprint, not the token itself: whoever can read the table should
-- not be able to resume someone else's run with it.
--
-- `expires_at` is the ripcord. A service that never answers must not leave a run on
-- `waiting` forever — the cleaner resumes expired jobs with `expired`.

CREATE TABLE IF NOT EXISTS app.application_solver_job (
  id             SERIAL PRIMARY KEY,
  app_id         INTEGER NOT NULL REFERENCES app.application(id) ON DELETE CASCADE,
  model_name     VARCHAR(60) NOT NULL,
  structure_hash TEXT NOT NULL,          -- which version of the model is being computed
  engine         TEXT NOT NULL,
  seed           INTEGER NOT NULL,
  time_budget_ms INTEGER NOT NULL,
  -- The waiting run. NULL is permitted: a job without a workflow (test run) waits for
  -- nobody and is only logged.
  run_id         INTEGER REFERENCES app.workflow_run(id) ON DELETE SET NULL,
  result_key     TEXT,
  status         TEXT NOT NULL DEFAULT 'queued',   -- queued | running | done | failed | expired
  -- SHA-256 of the callback token (never the token itself).
  callback_hash  TEXT NOT NULL,
  callback_used  BOOLEAN NOT NULL DEFAULT false,   -- single use, against replay
  expires_at     TIMESTAMPTZ NOT NULL,
  result         JSONB,
  error          TEXT,
  created_at     TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  finished_at    TIMESTAMPTZ
);

-- The cleaner looks for open jobs past the deadline; the operations view looks per app.
CREATE INDEX IF NOT EXISTS idx_solver_job_open
  ON app.application_solver_job (status, expires_at)
  WHERE status IN ('queued', 'running');
CREATE INDEX IF NOT EXISTS idx_solver_job_app ON app.application_solver_job (app_id, created_at DESC);

COMMENT ON TABLE app.application_solver_job IS
  'Auftragsregister des Solver-Dienstes — wer wartet worauf, und womit weist sich der Rückruf aus (ADR 0151).';
COMMENT ON COLUMN app.application_solver_job.callback_hash IS
  'SHA-256 des Einmal-Tokens; das Token selbst verlässt den Prozess nur einmal, zum Dienst.';
COMMENT ON COLUMN app.application_solver_job.expires_at IS
  'Nach dieser Zeit setzt der Aufräumer den wartenden Lauf mit Status "expired" fort.';
