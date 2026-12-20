-- 249_aufgaben_betrieb.sql
-- Operation of the tasks (ADR 0417).
--
-- 1. Deadline at the wait point: the engine sets `due_at` on pausing from `dueHours`; the deadline guard
--    follows the `overdue` edge after expiry or reminds once (`reminded_at`). On resuming
--    both are cleared.
-- 2. Record reference: `subject_app_id`/`subject_collection`/`subject_key` — a run belongs to
--    “Angebot A-17” (quote A-17). Set at start via the button or via the step `set_subject`.
-- 3. Fields for the elements: `workflow-trigger` sets the reference at start, `workflow-status`
--    filters by it — on a record page it shows only the runs of that record.
--
-- Claiming a group task (W14) needs no column: it lives in the waiting state
-- (`resume_state.claim`) and disappears with it.

BEGIN;

ALTER TABLE app.workflow_run
  ADD COLUMN IF NOT EXISTS due_at timestamptz,
  ADD COLUMN IF NOT EXISTS reminded_at timestamptz,
  ADD COLUMN IF NOT EXISTS subject_app_id integer,
  ADD COLUMN IF NOT EXISTS subject_collection text,
  ADD COLUMN IF NOT EXISTS subject_key text;

CREATE INDEX IF NOT EXISTS idx_workflow_run_frist
  ON app.workflow_run (due_at) WHERE status = 'waiting' AND due_at IS NOT NULL;
CREATE INDEX IF NOT EXISTS idx_workflow_run_subject
  ON app.workflow_run (subject_app_id, subject_collection, subject_key)
  WHERE subject_key IS NOT NULL;

COMMENT ON COLUMN app.workflow_run.due_at IS 'Frist des Wartepunkts (dueHours, ADR 0417).';
COMMENT ON COLUMN app.workflow_run.subject_key IS
  'Datensatz, an den der Lauf gebunden ist (mit subject_app_id/subject_collection, ADR 0417).';

INSERT INTO app.config_schema (scope, field_key, definition, sort_order) VALUES
('element.workflow-trigger', 'subjectCollection',
 '{"type":"text","label":"Datensatz: Tabelle","group":"Daten","rank":"expert","sortOrder":2210,"helpText":"Bindet den Lauf an einen Datensatz dieser App — Tabelle (z. B. angebote). Zusammen mit dem Schlüssel."}', 2210),
('element.workflow-trigger', 'subjectKey',
 '{"type":"token","label":"Datensatz: Schlüssel","group":"Daten","rank":"expert","sortOrder":2220,"helpText":"Schlüssel des Datensatzes, z. B. ${params.id} oder ${page.elements.tabelle.value.record_key}. Wird beim Start aufgelöst."}', 2220),
('element.workflow-status', 'subjectCollection',
 '{"type":"text","label":"Nur Läufe zu Datensatz: Tabelle","group":"Daten","rank":"expert","sortOrder":2210,"helpText":"Zeigt nur Läufe, die an einen Datensatz dieser Tabelle gebunden sind — zusammen mit dem Schlüssel."}', 2210),
('element.workflow-status', 'subjectKey',
 '{"type":"token","label":"Nur Läufe zu Datensatz: Schlüssel","group":"Daten","rank":"expert","sortOrder":2220,"helpText":"Schlüssel, z. B. ${params.id} — auf einer Datensatz-Seite die Läufe dieses Datensatzes."}', 2220)
ON CONFLICT (scope, field_key) DO UPDATE
  SET definition = EXCLUDED.definition, sort_order = EXCLUDED.sort_order;

COMMIT;
