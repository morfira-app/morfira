-- 142_solver_job_werte.sql
-- The values on the job (ADR 0151, addendum).
--
-- The service computes on a **compiled** instance and returns an assignment — numbers per
-- variable. The result rows are built from it, and for that the index sets are needed: which
-- row from `auftraege` and which from `maschinen` is behind variable 4711? This mapping
-- lives in the instance, and that arises from structure AND values.
--
-- At the callback the step is long past; its `vars` state does lie in the `resume_state`, but
-- the values of the solver run are not guaranteed to be found there (they may come from a token
-- whose source has changed in the meantime). That is why they travel with the job: record once
-- what was computed — the same promise as `structure_hash` for the structure.
--
-- Own migration instead of a change to 141: an applied migration is never edited.

ALTER TABLE app.application_solver_job
  ADD COLUMN IF NOT EXISTS values JSONB;

COMMENT ON COLUMN app.application_solver_job.values IS
  'Die Laufzeitwerte dieses Auftrags — nötig, um aus der Belegung des Dienstes wieder Zeilen zu bauen.';
