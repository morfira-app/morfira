-- 248_meine_aufgaben.sql
-- “Meine Aufgaben” (My tasks), user log and justification (ADR 0416).
--
-- 1. `workflow_run_step.anzeige`: the log line for users — the resolved `logText` template
--    of the step. Raw outputs (`output`) are seen only by admins; users see this line, decisions
--    together with their justification, and which records the run changed (without content).
-- 2. Element `task-list` (“Meine Aufgaben”): the waiting approvals and tasks across all workflows
--    of the app, filtered to the own assignment, with a jump to the page of the step.
-- 3. `workflow-status.showProtocol`: the log per run can be expanded.

BEGIN;

ALTER TABLE app.workflow_run_step ADD COLUMN IF NOT EXISTS anzeige text;
COMMENT ON COLUMN app.workflow_run_step.anzeige IS
  'Protokollzeile für Anwender: aufgelöste logText-Vorlage des Schritts (ADR 0416).';

INSERT INTO app.config_schema (scope, field_key, definition, sort_order) VALUES
('element.task-list', 'title',
 '{"type":"token","label":"Titel","group":"Inhalt","rank":"normal","sortOrder":1010,"localizable":true,"helpText":"Leer = „Meine Aufgaben“."}', 1010),
('element.task-list', 'emptyText',
 '{"type":"token","label":"Leertext","group":"Inhalt","rank":"expert","sortOrder":1020,"localizable":true,"helpText":"Angezeigt, wenn nichts auf dich wartet."}', 1020),
('element.task-list', 'workflowIds',
 '{"type":"json","label":"Workflows","group":"Daten","rank":"normal","sortOrder":2010,"helpText":"Kennungen der Workflows, deren Aufgaben erscheinen — z. B. [12, 15]. Leer = alle Workflows, die diese App einbindet."}', 2010),
('element.task-list', 'pageSlug',
 '{"type":"text","label":"Seite für Aufgaben","group":"Verhalten","rank":"normal","sortOrder":5010,"helpText":"Seite mit dem Element „User-Interaktion“, falls der Schritt selbst keine nennt. Geöffnet mit ?runId=."}', 5010),
('element.task-list', 'approvalPageSlug',
 '{"type":"text","label":"Seite für Freigaben","group":"Verhalten","rank":"normal","sortOrder":5020,"helpText":"Seite mit der Freigabe-Inbox für Freigaben, deren Schritt keine Seite nennt. Leer = der Eintrag zeigt die Freigabe ohne Absprung."}', 5020),
('element.task-list', 'showProtocol',
 '{"type":"boolean","label":"Protokoll je Aufgabe","group":"Verhalten","rank":"normal","sortOrder":5030,"defaultValue":true,"helpText":"Unter jeder Aufgabe aufklappbar, was der Lauf bisher getan hat."}', 5030),
('element.task-list', 'maxEntries',
 '{"type":"number","label":"Max. Einträge","group":"Ordnung","rank":"normal","sortOrder":4010,"defaultValue":20}', 4010),
('element.task-list', 'autoRefresh',
 '{"type":"boolean","label":"Automatisch aktualisieren","group":"Verhalten","rank":"normal","sortOrder":5040,"defaultValue":true,"helpText":"Alle 30 s neu laden — neue Aufgaben erscheinen ohne Neuladen der Seite."}', 5040),
('element.workflow-status', 'showProtocol',
 '{"type":"boolean","label":"Protokoll je Lauf","group":"Verhalten","rank":"normal","sortOrder":5020,"defaultValue":true,"helpText":"Je Lauf aufklappbar: die Protokollzeilen der Schritte, Entscheidungen mit Begründung und die geänderten Datensätze."}', 5020)
ON CONFLICT (scope, field_key) DO UPDATE
  SET definition = EXCLUDED.definition, sort_order = EXCLUDED.sort_order;

COMMIT;
