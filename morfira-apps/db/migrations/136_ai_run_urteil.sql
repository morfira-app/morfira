-- 136_ai_run_urteil.sql
-- The verdict on the run (ADR 0121).
--
-- The run record from mig. 135 records WHAT happened. Whether it was good is known only to the human who
-- gave the order — and they know it exactly once: at the moment they read the answer.
-- Without this place a log stays a pile and never becomes a finding: after two weeks
-- three hundred runs lie there, and nobody finds the three interesting ones anymore.
--
-- `expectation` is the actual field. A thumbs-down says “wrong”; only the sentence
-- “I had expected …” says what the cause was — and only that can be translated into a change.
--
-- The rater rates their own run, and only that (decision E3): the enforcement
-- lives in the query (`WHERE id = $1 AND username = $2`), not in a check before it.

BEGIN;

ALTER TABLE app.ai_run
  -- up | down — deliberately two-valued. A scale from 1 to 5 invites retreating to the middle,
  -- and “mediocre” is not an insight from which a change follows.
  ADD COLUMN IF NOT EXISTS rating TEXT,
  -- What the human had expected. Free text, because any preselection narrows the answer that one
  -- does not yet know.
  ADD COLUMN IF NOT EXISTS expectation TEXT,
  ADD COLUMN IF NOT EXISTS rated_at TIMESTAMPTZ;

-- The evaluation asks “which runs were criticized?” — across all apps, newest first.
-- Partial: rated runs are the minority, and only they are searched for this way.
CREATE INDEX IF NOT EXISTS idx_ai_run_rated
  ON app.ai_run (rating, rated_at DESC) WHERE rating IS NOT NULL;

COMMIT;
