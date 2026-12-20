-- Migration 089: 'json-field' element (E1) — editable JSON/code field (CodeMirror). Closes the
-- palette gap “only a read-only json tree, no editable JSON/code editor”. Consumers include:
-- plugin config, agent output_schema/variables, channel config, setup guardrails.
-- Schema-driven element (rule 15 / ADR 0002): config fields as config_schema rows, no
-- schema change. The shared CodeMirror JSON editor also feeds the record-form field type 'json'.
-- The element publishes its text under the reference name (${page.elements.<ref>.value}).
BEGIN;

INSERT INTO app.config_schema (scope, field_key, definition, sort_order) VALUES
('element.json-field', 'label',        '{"type":"token","label":"Bezeichnung","group":"Allgemein","localizable":true}', 10),
('element.json-field', 'defaultValue', '{"type":"json","label":"Standardwert (JSON)","group":"Allgemein","helpText":"Anfangsinhalt des Editors; Token erlaubt."}', 20),
('element.json-field', 'height',       '{"type":"text","label":"Höhe","group":"Darstellung","defaultValue":"160px","placeholder":"160px"}', 30),
('element.json-field', 'placeholder',  '{"type":"text","label":"Platzhalter","group":"Darstellung"}', 40),
('element.json-field', 'autoApply',    '{"type":"boolean","label":"Automatisch anwenden","group":"Verhalten","defaultValue":false,"advanced":true,"helpText":"Bei gültigem JSON abhängige Elemente neu laden (Standard: aus — der Wert wird meist von einer Aktion gelesen)."}', 50),
('element.json-field', 'helpText',     '{"type":"text","label":"Hilfetext","group":"Darstellung","advanced":true}', 60)
ON CONFLICT (scope, field_key) DO UPDATE SET definition = EXCLUDED.definition, sort_order = EXCLUDED.sort_order;

COMMIT;
