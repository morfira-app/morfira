-- 059_workflow_status_matrix_config.sql
-- config_schema of the `workflow-status` element for the new run×step matrix. The former flat
-- set (workflowId/statusFilter/showSteps, mig. 017) is replaced by ONE structured editor
-- `workflowSource` ({workflowId, steps[], interactionPageSlug}): workflow + steps to show
-- (columns) + interaction page (jump target). Existing element configs with top-level
-- `workflowId` stay runnable thanks to a fallback in the element. Migration 017 is not edited.

BEGIN;

DELETE FROM app.config_schema
 WHERE scope = 'element.workflow-status'
   AND field_key IN ('workflowId', 'statusFilter', 'showSteps');

INSERT INTO app.config_schema (scope, field_key, definition, sort_order) VALUES
('element.workflow-status', 'title',          '{"type":"token","label":"Titel","group":"Allgemein","localizable":true}', 10),
('element.workflow-status', 'workflowSource', '{"type":"workflow-source","label":"Workflow & Steps","group":"Daten","helpText":"Workflow wählen, anzuzeigende Steps und die Interaktionsseite festlegen."}', 20),
('element.workflow-status', 'maxEntries',     '{"type":"number","label":"Max. Läufe","group":"Darstellung","defaultValue":10}', 40),
('element.workflow-status', 'autoRefresh',    '{"type":"boolean","label":"Auto-Aktualisierung","group":"Darstellung","defaultValue":false,"helpText":"Alle 15 s neu laden (für wartende/laufende Runs)."}', 50)
ON CONFLICT (scope, field_key) DO UPDATE SET definition = EXCLUDED.definition, sort_order = EXCLUDED.sort_order;

COMMIT;
