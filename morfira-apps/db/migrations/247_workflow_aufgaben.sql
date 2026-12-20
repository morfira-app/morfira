-- 247_workflow_aufgaben.sql
-- Tasks with a contract and run storage (ADR 0415).
--
-- 1. `workflow_run_file`: files of a run as bytes with a foreign key to the run. At a wait point a file envelope
--    used to stand completely base64-encoded in `resume_state` — a PDF
--    of 8 MB as text in a row that every approval list reads. Now a reference stands there,
--    and on resuming the file becomes an envelope again. What a human uploads to a task
--    also lands here. A workflow has no app, hence no resources folder; with the run
--    the bytes disappear (retention `workflow_runs`, CASCADE), and every backup carries them along.
-- 2. `element.workflow-interaction` / `fieldRefs`: fields of the task whose value another
--    element of the page supplies (`{ "<field>": "<ref_name>" }`) — this is how the admin builds the inputs from
--    ordinary elements, and the server still checks them against the contract.

BEGIN;

CREATE TABLE IF NOT EXISTS app.workflow_run_file (
  id          uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  run_id      integer NOT NULL REFERENCES app.workflow_run(id) ON DELETE CASCADE,
  filename    text,
  mime_type   text,
  size        integer NOT NULL,
  bytes       bytea NOT NULL,
  source      text NOT NULL CHECK (source IN ('run', 'upload')),
  created_by  text,
  created_at  timestamptz NOT NULL DEFAULT now()
);

CREATE INDEX IF NOT EXISTS idx_workflow_run_file_run ON app.workflow_run_file (run_id);

COMMENT ON TABLE app.workflow_run_file IS
  'Dateien eines Workflow-Laufs: ausgelagert am Wartepunkt oder an einer Aufgabe hochgeladen (ADR 0415).';

INSERT INTO app.config_schema (scope, field_key, definition, sort_order) VALUES
('element.workflow-interaction', 'fieldRefs',
 '{"type":"json","label":"Felder aus anderen Elementen","group":"Daten","rank":"normal","sortOrder":2010,"helpText":"Für Aufgaben mit Feldern: Je Feld das Element dieser Seite, dessen Wert eingetragen wird — z. B. {\"rabatt\": \"rabatt_eingabe\"}. Das Feld erscheint dann nicht noch einmal im Formular; der Server prüft den Wert wie jede andere Eingabe."}', 2010)
ON CONFLICT (scope, field_key) DO UPDATE
  SET definition = EXCLUDED.definition, sort_order = EXCLUDED.sort_order;

COMMIT;
