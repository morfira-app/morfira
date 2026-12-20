-- Migration 017: config_schema seed data for the report/workflow/AI page elements.
-- Pure data — no renderer/editor code (plugin architecture,
-- coding rule 15). The editor generates the forms from here.
--
-- Elements: pdf-preview (inline PDF of an application_report), workflow-status (run monitoring),
-- workflow-trigger (start a workflow from the page), ai-chat + ai-summary (env-gated LLM).
BEGIN;

-- ── pdf-preview ──────────────────────────────────────────────────────────────

-- element.pdf-preview
INSERT INTO app.config_schema (scope, field_key, definition, sort_order) VALUES
('element.pdf-preview', 'reportId',         '{"type":"number","label":"Berichtsvorlage (ID)","group":"Daten","helpText":"ID einer aktiven application_report (Admin → Berichte). Pflicht."}', 10),
('element.pdf-preview', 'autoLoad',         '{"type":"boolean","label":"Automatisch laden","group":"Verhalten","defaultValue":true,"helpText":"PDF beim Öffnen und bei Parameteränderung (debounced) erzeugen."}', 20),
('element.pdf-preview', 'showDownload',     '{"type":"boolean","label":"Download-Button","group":"Darstellung","defaultValue":true}', 30),
('element.pdf-preview', 'downloadFilename', '{"type":"text","label":"Download-Dateiname","group":"Darstellung","placeholder":"dokument.pdf","advanced":true}', 40),
('element.pdf-preview', 'downloadLabel',    '{"type":"token","label":"Download-Beschriftung","group":"Darstellung","localizable":true,"advanced":true}', 50),
('element.pdf-preview', 'height',           '{"type":"text","label":"Höhe","group":"Darstellung","defaultValue":"600px","placeholder":"600px"}', 60),
('element.pdf-preview', 'maxHeight',        '{"type":"text","label":"Maximale Höhe","group":"Darstellung","advanced":true}', 70)
ON CONFLICT (scope, field_key) DO UPDATE SET definition = EXCLUDED.definition, sort_order = EXCLUDED.sort_order;

-- ── workflow-status ──────────────────────────────────────────────────────────

-- element.workflow-status
INSERT INTO app.config_schema (scope, field_key, definition, sort_order) VALUES
('element.workflow-status', 'title',        '{"type":"token","label":"Titel","group":"Allgemein","localizable":true}', 10),
('element.workflow-status', 'workflowId',   '{"type":"number","label":"Workflow (ID)","group":"Daten","advanced":true,"helpText":"Leer = alle Workflows."}', 20),
('element.workflow-status', 'statusFilter', '{"type":"select","label":"Status-Filter","group":"Daten","options":[{"value":"","label":"Alle"},{"value":"running","label":"Laufend"},{"value":"success","label":"Erfolgreich"},{"value":"error","label":"Fehlgeschlagen"},{"value":"waiting","label":"Wartend"},{"value":"aborted","label":"Abgebrochen"}]}', 30),
('element.workflow-status', 'maxEntries',   '{"type":"number","label":"Max. Einträge","group":"Darstellung","defaultValue":5}', 40),
('element.workflow-status', 'showSteps',    '{"type":"boolean","label":"Schritte anzeigen","group":"Darstellung","defaultValue":true,"helpText":"Einzelne Steps je Lauf ausklappbar anzeigen."}', 50)
ON CONFLICT (scope, field_key) DO UPDATE SET definition = EXCLUDED.definition, sort_order = EXCLUDED.sort_order;

-- ── workflow-trigger ─────────────────────────────────────────────────────────

-- element.workflow-trigger
INSERT INTO app.config_schema (scope, field_key, definition, sort_order) VALUES
('element.workflow-trigger', 'workflowId',    '{"type":"number","label":"Workflow (ID)","group":"Daten","helpText":"ID des zu startenden Workflows. Pflicht."}', 10),
('element.workflow-trigger', 'label',         '{"type":"token","label":"Überschrift","group":"Allgemein","localizable":true}', 20),
('element.workflow-trigger', 'description',   '{"type":"token","label":"Beschreibung","group":"Allgemein","multiline":true,"localizable":true}', 30),
('element.workflow-trigger', 'buttonLabel',   '{"type":"token","label":"Button-Beschriftung","group":"Darstellung","localizable":true}', 40),
('element.workflow-trigger', 'confirm',       '{"type":"boolean","label":"Bestätigung","group":"Verhalten","defaultValue":true}', 50),
('element.workflow-trigger', 'confirmText',   '{"type":"token","label":"Bestätigungstext","group":"Verhalten","localizable":true,"advanced":true}', 60),
('element.workflow-trigger', 'payloadFields', '{"type":"json","label":"Eingabefelder","group":"Daten","advanced":true,"helpText":"Array: [{\"key\":\"MONAT\",\"label\":\"Monat\",\"placeholder\":\"2026-05\"}]. Werte reisen als Variablen."}', 70),
('element.workflow-trigger', 'pollStatus',    '{"type":"boolean","label":"Status verfolgen","group":"Verhalten","defaultValue":false,"helpText":"Run-Status nach Start alle 2s (max. 60s) abfragen."}', 80)
ON CONFLICT (scope, field_key) DO UPDATE SET definition = EXCLUDED.definition, sort_order = EXCLUDED.sort_order;

-- ── ai-chat ──────────────────────────────────────────────────────────────────

-- element.ai-chat
INSERT INTO app.config_schema (scope, field_key, definition, sort_order) VALUES
('element.ai-chat', 'systemPrompt',   '{"type":"token","label":"System-Prompt","group":"KI","multiline":true,"helpText":"Rolle/Anweisungen für die KI. Tokens ${…} werden aufgelöst."}', 10),
('element.ai-chat', 'contextSources', '{"type":"json","label":"Kontext-Quellen","group":"Daten","helpText":"Array (max. 10): [{\"type\":\"sql\",\"query\":\"SELECT …\",\"label\":\"KPIs\"}]. type: sql | external_sql (mit connectorId). Read-only."}', 20),
('element.ai-chat', 'apiLabel',       '{"type":"text","label":"KI-Anzeigename","group":"Darstellung","placeholder":"KI"}', 30),
('element.ai-chat', 'placeholder',    '{"type":"token","label":"Platzhalter","group":"Darstellung","localizable":true,"advanced":true}', 40),
('element.ai-chat', 'emptyText',      '{"type":"token","label":"Leertext","group":"Darstellung","localizable":true,"advanced":true}', 50),
('element.ai-chat', 'temperature',    '{"type":"number","label":"Temperatur","group":"KI","defaultValue":0.7,"helpText":"Kreativität 0–2.","advanced":true}', 60),
('element.ai-chat', 'maxTokens',      '{"type":"number","label":"Max. Tokens","group":"KI","advanced":true}', 70),
('element.ai-chat', 'maxHeight',      '{"type":"text","label":"Max. Höhe","group":"Darstellung","defaultValue":"500px","advanced":true}', 80)
ON CONFLICT (scope, field_key) DO UPDATE SET definition = EXCLUDED.definition, sort_order = EXCLUDED.sort_order;

-- ── ai-summary ───────────────────────────────────────────────────────────────

-- element.ai-summary
INSERT INTO app.config_schema (scope, field_key, definition, sort_order) VALUES
('element.ai-summary', 'title',               '{"type":"token","label":"Titel","group":"Allgemein","localizable":true}', 10),
('element.ai-summary', 'systemPrompt',        '{"type":"token","label":"System-Prompt","group":"KI","multiline":true,"helpText":"Rolle/Anweisungen für die Zusammenfassung."}', 20),
('element.ai-summary', 'prompt',              '{"type":"token","label":"Auftrag","group":"KI","multiline":true,"helpText":"Konkreter Auftrag an die KI (z. B. \"Fasse die heutige Performance zusammen\")."}', 30),
('element.ai-summary', 'contextSources',      '{"type":"json","label":"Kontext-Quellen","group":"Daten","helpText":"Identisch zum KI-Chat: Array (max. 10) aus sql/external_sql-Quellen. Read-only."}', 40),
('element.ai-summary', 'maxTokens',           '{"type":"number","label":"Max. Tokens","group":"KI","defaultValue":500,"advanced":true}', 50),
('element.ai-summary', 'autoGenerate',        '{"type":"boolean","label":"Automatisch generieren","group":"Verhalten","defaultValue":true}', 60),
('element.ai-summary', 'refreshOnDataChange', '{"type":"boolean","label":"Bei Datenänderung neu","group":"Verhalten","defaultValue":false,"helpText":"Neu generieren, wenn sich Seiten-Werte (Filter) ändern."}', 70)
ON CONFLICT (scope, field_key) DO UPDATE SET definition = EXCLUDED.definition, sort_order = EXCLUDED.sort_order;

COMMIT;
