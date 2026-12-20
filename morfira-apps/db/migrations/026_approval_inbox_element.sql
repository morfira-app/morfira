-- Migration 026: config_schema seed data for the approval-inbox element. Pure data — no
-- renderer/editor code (plugin architecture, coding rule 15). The element lists waiting
-- workflow runs (R12 approval/waiting state) via GET /api/apps/:appId/approvals and releases them
-- via POST /api/apps/:appId/workflow-runs/:runId/resume (RBAC editor) or rejects them.
BEGIN;

-- element.approval-inbox
INSERT INTO app.config_schema (scope, field_key, definition, sort_order) VALUES
('element.approval-inbox', 'title',      '{"type":"token","label":"Titel","group":"Allgemein","localizable":true}', 10),
('element.approval-inbox', 'maxEntries', '{"type":"number","label":"Max. Einträge","group":"Darstellung","defaultValue":10}', 20),
('element.approval-inbox', 'confirm',    '{"type":"boolean","label":"Bestätigung vor Entscheidung","group":"Verhalten","defaultValue":true}', 30),
('element.approval-inbox', 'emptyText',  '{"type":"token","label":"Leertext","group":"Darstellung","localizable":true,"advanced":true}', 40)
ON CONFLICT (scope, field_key) DO UPDATE SET definition = EXCLUDED.definition, sort_order = EXCLUDED.sort_order;

COMMIT;
