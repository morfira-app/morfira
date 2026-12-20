-- 208_workflow_wartepunkt_endstand.sql
-- Wait points get their final state filled in afterward (ADR 0309, finding V3-B4).
--
-- Until here the step at which a run waited (approval, interaction, solver job) stayed
-- at `waiting` in the log after the decision. Since this version, resuming sets it to
-- `success` and writes decision and decider into the output. For existing data: a
-- waiting step that the run has moved past was decided — the run no longer waits,
-- or a later step has begun. It becomes `success`. Which decision it was we do not know
-- here; it is in the audit log (`resume_workflow`). End and output stay unchanged.
-- The most recent waiting step of a waiting run stays as it is: the run is waiting for it.

BEGIN;

UPDATE app.workflow_run_step s
   SET status = 'success'
  FROM app.workflow_run r
 WHERE s.run_id = r.id
   AND s.status = 'waiting'
   AND (r.status <> 'waiting'
        OR EXISTS (SELECT 1 FROM app.workflow_run_step spaeter
                    WHERE spaeter.run_id = s.run_id AND spaeter.step_index > s.step_index));

COMMIT;
