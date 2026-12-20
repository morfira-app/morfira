-- 060_workflow_interaction_element.sql
-- config_schema of the new `workflow-interaction` element (ADR 0037). The element is run-bound:
-- input rows, columns (editable/extra) and the responsibility come from the step config of the
-- `user_interaction` workflow step (read via `?runId=`), so the element config is deliberately
-- minimal (appearance only). New element type = registry entry (code) + these config_schema rows
-- (coding rule 15), no further table.

BEGIN;

INSERT INTO app.config_schema (scope, field_key, definition, sort_order) VALUES
('element.workflow-interaction', 'title',     '{"type":"token","label":"Titel","group":"Allgemein","localizable":true,"helpText":"Leer = Name des Workflows."}', 10),
('element.workflow-interaction', 'emptyText', '{"type":"token","label":"Leer-Text","group":"Darstellung","localizable":true,"helpText":"Angezeigt, wenn keine Zeilen vorhanden sind."}', 20),
('element.workflow-interaction', 'confirm',   '{"type":"boolean","label":"Ablehnen bestätigen","group":"Darstellung","defaultValue":true,"helpText":"Vor dem Ablehnen/Zurückgeben eine Rückfrage anzeigen."}', 30)
ON CONFLICT (scope, field_key) DO UPDATE SET definition = EXCLUDED.definition, sort_order = EXCLUDED.sort_order;

COMMIT;
