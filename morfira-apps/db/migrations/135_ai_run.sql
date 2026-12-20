-- 135_ai_run.sql
-- The bracket around an AI run (ADR 0120).
--
-- Until now the parts of a run lay in three logs that did not know each other: the
-- prompt in the conversation thread (`ai_conversation`), the actions in the `audit_log`, and iterations,
-- tool calls and usage only transiently in the result object. Whoever wanted to
-- reconstruct a failed run had to guess via timestamps.
--
-- One row = one turn. It is created **before** the run and completed afterwards: only this way
-- do the tools know their run identifier while they write — and a crashed run
-- still leaves a row. That one is precisely the interesting one.
--
-- `budget` sits next to `iterations` because finding B3 could not be evaluated otherwise: without the limit
-- it is impossible to tell whether a run failed on the task or on the budget.
--
-- `suite_version` and `prompt_hash` record **what** it ran against. Without them an old
-- finding cannot be told apart from a fixed one.

BEGIN;

CREATE TABLE app.ai_run (
  id              SERIAL PRIMARY KEY,
  app_id          INTEGER REFERENCES app.application(id) ON DELETE CASCADE,
  username        TEXT NOT NULL,
  -- builder | assistant | skill — the same worlds as `ai_conversation.kind`, plus the skill agent.
  kind            TEXT NOT NULL DEFAULT 'builder',
  prompt          TEXT NOT NULL,
  -- What actually computed. The per-run model override was so far not readable anywhere.
  model           TEXT,
  connection_slug TEXT,
  iterations      INTEGER,
  budget          INTEGER,
  -- NULL = ended regularly; otherwise the reason (today: max_iterations).
  stop_reason     TEXT,
  -- [{ name, input }] — the tool history, which shows WHAT the agent tried.
  tool_calls      JSONB NOT NULL DEFAULT '[]',
  input_tokens    INTEGER,
  output_tokens   INTEGER,
  duration_ms     INTEGER,
  reply           TEXT,
  -- The checkpoint to which this run can be rolled back (ADR 0041).
  checkpoint_id   INTEGER,
  suite_version   TEXT,
  prompt_hash     TEXT,
  conversation_id INTEGER REFERENCES app.ai_conversation(id) ON DELETE SET NULL,
  started_at      TIMESTAMPTZ NOT NULL DEFAULT now(),
  finished_at     TIMESTAMPTZ
);

-- Read access is always “the latest runs of this user” or “of this app”.
CREATE INDEX idx_ai_run_user ON app.ai_run(username, started_at DESC);
CREATE INDEX idx_ai_run_app ON app.ai_run(app_id, started_at DESC);

-- The action trail stays where it is — it only gets the identifier of its run (linked, not
-- duplicated; ADR 0102 made the same decision for the user assistant).
-- `SET NULL`: if a run disappears through the retention rule, the audit entry remains — it is
-- the evidence, the run only its explanation.
ALTER TABLE app.audit_log
  ADD COLUMN IF NOT EXISTS run_id INTEGER REFERENCES app.ai_run(id) ON DELETE SET NULL;

-- Partial: only the rows of an AI run, the rest of the log stays untouched.
CREATE INDEX IF NOT EXISTS idx_audit_log_run
  ON app.audit_log(run_id) WHERE run_id IS NOT NULL;

COMMIT;
