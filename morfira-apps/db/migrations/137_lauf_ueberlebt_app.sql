-- 137_lauf_ueberlebt_app.sql
--
-- A run is a log, not an appendage of the app (ADR 0130).
--
-- `ai_run.app_id` so far deleted along via CASCADE: whoever removes an app removes every trace of what
-- the assistant ever did in it. On 2026-09-03 the test bench thereby destroyed **fourteen of its own
-- runs** — it creates a throwaway app per case and cleans it up at the end; runs 30
-- to 43 were gone from the table within minutes, along with any possibility of comparing the
-- step counts across a series.
--
-- The question “what did the assistant do back then?” remains legitimate, especially when the app is gone —
-- in the case of an accidentally deleted one even more so. That the deletion takes the evidence along
-- is exactly the property that an audit-like record must not have.
--
-- **The precedent is in the same table:** `conversation_id` has always been SET NULL. A
-- deleted conversation thread does not take the run along; a deleted app did. There is
-- no reason for that, only an oversight.
--
-- Price: runs of deleted apps remain. They are recognizable via `app_id IS NULL` and
-- thereby fall under the retention rules (ADR 0045), if someone enters them there.

ALTER TABLE app.ai_run DROP CONSTRAINT IF EXISTS ai_run_app_id_fkey;

ALTER TABLE app.ai_run
  ADD CONSTRAINT ai_run_app_id_fkey
  FOREIGN KEY (app_id) REFERENCES app.application(id) ON DELETE SET NULL;

COMMENT ON COLUMN app.ai_run.app_id IS
  'Die App, in der der Lauf arbeitete — NULL, wenn sie inzwischen gelöscht wurde. Der Lauf bleibt: '
  'Er ist ein Protokoll, kein Anhängsel der App (ADR 0130).';
