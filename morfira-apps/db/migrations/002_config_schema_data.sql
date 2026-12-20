-- Migration 002: config_schema seed data for all element types
BEGIN;

-- ── element.text ─────────────────────────────────────────────────────────────
INSERT INTO app.config_schema (scope, field_key, definition, sort_order) VALUES
('element.text', 'content',      '{"type":"token","label":"Inhalt","group":"Daten","placeholder":"Text oder ${token}…","multiline":true}', 10),
('element.text', 'renderMode',   '{"type":"select","label":"Darstellungsmodus","group":"Daten","defaultValue":"text","options":[{"value":"text","label":"Text"},{"value":"markdown","label":"Markdown"},{"value":"html","label":"HTML (vertrauenswürdig)"}]}', 20),
('element.text', 'style.align',  '{"type":"select","label":"Ausrichtung","group":"Darstellung","options":[{"value":"left","label":"Links"},{"value":"center","label":"Mitte"},{"value":"right","label":"Rechts"}]}', 30),
('element.text', 'style.fontSize','{"type":"text","label":"Schriftgröße","group":"Darstellung","placeholder":"14px","advanced":true}', 40),
('element.text', 'style.color',  '{"type":"color","label":"Textfarbe","group":"Darstellung","advanced":true}', 50)
ON CONFLICT (scope, field_key) DO UPDATE SET definition = EXCLUDED.definition, sort_order = EXCLUDED.sort_order;

-- ── element.kpi ──────────────────────────────────────────────────────────────
INSERT INTO app.config_schema (scope, field_key, definition, sort_order) VALUES
('element.kpi', 'label',         '{"type":"token","label":"Bezeichnung","group":"Daten"}', 10),
('element.kpi', 'valueColumn',   '{"type":"text","label":"Wertespalte","group":"Daten","defaultValue":"value","placeholder":"value"}', 20),
('element.kpi', 'prefix',        '{"type":"text","label":"Präfix","group":"Darstellung","placeholder":"€"}', 30),
('element.kpi', 'suffix',        '{"type":"text","label":"Suffix","group":"Darstellung","placeholder":"%"}', 40),
('element.kpi', 'trendColumn',   '{"type":"text","label":"Trendspalte","group":"Trend","placeholder":"trend_value","advanced":true}', 50),
('element.kpi', 'trendFormat',   '{"type":"select","label":"Trendformat","group":"Trend","advanced":true,"options":[{"value":"absolute","label":"Absolut"},{"value":"percent","label":"Prozent"}],"dependsOn":{"field":"trendColumn","value":""}}', 60),
('element.kpi', 'thresholds',    '{"type":"json","label":"Schwellenwerte","group":"Darstellung","advanced":true,"helpText":"Array: [{\"value\":100,\"color\":\"#22c55e\"}]"}', 70)
ON CONFLICT (scope, field_key) DO UPDATE SET definition = EXCLUDED.definition, sort_order = EXCLUDED.sort_order;

-- ── element.button ───────────────────────────────────────────────────────────
INSERT INTO app.config_schema (scope, field_key, definition, sort_order) VALUES
('element.button', 'label',              '{"type":"token","label":"Beschriftung","group":"Allgemein"}', 10),
('element.button', 'variant',            '{"type":"select","label":"Stil","group":"Allgemein","defaultValue":"primary","options":[{"value":"primary","label":"Primär"},{"value":"secondary","label":"Sekundär"},{"value":"danger","label":"Gefahr"},{"value":"ghost","label":"Ghost"}]}', 20),
('element.button', 'action.type',        '{"type":"select","label":"Aktion","group":"Verhalten","defaultValue":"navigate","options":[{"value":"navigate","label":"Navigation"},{"value":"reload_data","label":"Daten neu laden"},{"value":"emit_event","label":"Event senden"}]}', 30),
('element.button', 'action.url',         '{"type":"token","label":"URL","group":"Verhalten","placeholder":"/app/seite","dependsOn":{"field":"action.type","value":"navigate"}}', 40),
('element.button', 'action.eventName',   '{"type":"text","label":"Event-Name","group":"Verhalten","dependsOn":{"field":"action.type","value":"emit_event"}}', 50),
('element.button', 'confirm.title',      '{"type":"text","label":"Bestätigungs-Titel","group":"Bestätigung","advanced":true}', 60),
('element.button', 'confirm.text',       '{"type":"text","label":"Bestätigungs-Text","group":"Bestätigung","advanced":true}', 70),
('element.button', 'disabled',           '{"type":"boolean","label":"Deaktiviert","group":"Verhalten","defaultValue":false,"advanced":true}', 80)
ON CONFLICT (scope, field_key) DO UPDATE SET definition = EXCLUDED.definition, sort_order = EXCLUDED.sort_order;

-- ── element.datepicker ───────────────────────────────────────────────────────
INSERT INTO app.config_schema (scope, field_key, definition, sort_order) VALUES
('element.datepicker', 'label',         '{"type":"text","label":"Bezeichnung","group":"Allgemein"}', 10),
('element.datepicker', 'defaultValue',  '{"type":"token","label":"Standardwert","group":"Allgemein","placeholder":"${sys.today}"}', 20),
('element.datepicker', 'required',      '{"type":"boolean","label":"Pflichtfeld","group":"Verhalten","defaultValue":false}', 30),
('element.datepicker', 'autoApply',     '{"type":"boolean","label":"Automatisch anwenden","group":"Verhalten","defaultValue":true}', 40),
('element.datepicker', 'helpText',      '{"type":"text","label":"Hilfetext","group":"Darstellung","advanced":true}', 50)
ON CONFLICT (scope, field_key) DO UPDATE SET definition = EXCLUDED.definition, sort_order = EXCLUDED.sort_order;

-- ── element.dropdown ─────────────────────────────────────────────────────────
INSERT INTO app.config_schema (scope, field_key, definition, sort_order) VALUES
('element.dropdown', 'label',        '{"type":"text","label":"Bezeichnung","group":"Allgemein"}', 10),
('element.dropdown', 'placeholder',  '{"type":"text","label":"Platzhalter","group":"Allgemein","defaultValue":"— Alle —"}', 20),
('element.dropdown', 'defaultValue', '{"type":"token","label":"Standardwert","group":"Allgemein"}', 30),
('element.dropdown', 'required',     '{"type":"boolean","label":"Pflichtfeld","group":"Verhalten","defaultValue":false}', 40),
('element.dropdown', 'autoApply',    '{"type":"boolean","label":"Automatisch anwenden","group":"Verhalten","defaultValue":true}', 50),
('element.dropdown', 'staticData',   '{"type":"json","label":"Statische Optionen","group":"Daten","helpText":"Array: [{\"value\":\"x\",\"label\":\"X\"}]"}', 60),
('element.dropdown', 'helpText',     '{"type":"text","label":"Hilfetext","group":"Darstellung","advanced":true}', 70)
ON CONFLICT (scope, field_key) DO UPDATE SET definition = EXCLUDED.definition, sort_order = EXCLUDED.sort_order;

-- ── element.multiselect ──────────────────────────────────────────────────────
INSERT INTO app.config_schema (scope, field_key, definition, sort_order) VALUES
('element.multiselect', 'label',      '{"type":"text","label":"Bezeichnung","group":"Allgemein"}', 10),
('element.multiselect', 'autoApply',  '{"type":"boolean","label":"Automatisch anwenden","group":"Verhalten","defaultValue":true}', 20),
('element.multiselect', 'size',       '{"type":"number","label":"Sichtbare Einträge","group":"Darstellung","defaultValue":5}', 30),
('element.multiselect', 'staticData', '{"type":"json","label":"Statische Optionen","group":"Daten","helpText":"Array: [{\"value\":\"x\",\"label\":\"X\"}]"}', 40),
('element.multiselect', 'helpText',   '{"type":"text","label":"Hilfetext","group":"Darstellung","advanced":true}', 50)
ON CONFLICT (scope, field_key) DO UPDATE SET definition = EXCLUDED.definition, sort_order = EXCLUDED.sort_order;

-- ── element.table ────────────────────────────────────────────────────────────
INSERT INTO app.config_schema (scope, field_key, definition, sort_order) VALUES
('element.table', 'columns',              '{"type":"json","label":"Spalten","group":"Daten","helpText":"Array von Spalten-Definitionen mit field, title, formatter…"}', 10),
('element.table', 'options.pagination',   '{"type":"boolean","label":"Paginierung","group":"Optionen","defaultValue":true}', 20),
('element.table', 'options.pageSize',     '{"type":"number","label":"Einträge pro Seite","group":"Optionen","defaultValue":25,"dependsOn":{"field":"options.pagination","value":true}}', 30),
('element.table', 'options.striped',      '{"type":"boolean","label":"Gestreift","group":"Darstellung","defaultValue":false}', 40),
('element.table', 'options.compact',      '{"type":"boolean","label":"Kompakt","group":"Darstellung","defaultValue":false}', 50),
('element.table', 'options.selectable',   '{"type":"boolean","label":"Auswählbar","group":"Verhalten","defaultValue":false}', 60),
('element.table', 'options.exportCsv',    '{"type":"boolean","label":"CSV-Export","group":"Verhalten","defaultValue":false,"advanced":true}', 70)
ON CONFLICT (scope, field_key) DO UPDATE SET definition = EXCLUDED.definition, sort_order = EXCLUDED.sort_order;

-- ── element.chart ────────────────────────────────────────────────────────────
INSERT INTO app.config_schema (scope, field_key, definition, sort_order) VALUES
('element.chart', 'chartType',        '{"type":"select","label":"Diagrammtyp","group":"Daten","defaultValue":"bar","options":[{"value":"bar","label":"Balken"},{"value":"line","label":"Linie"},{"value":"pie","label":"Torte"},{"value":"doughnut","label":"Donut"}]}', 10),
('element.chart', 'labelColumn',      '{"type":"text","label":"Beschriftungsspalte","group":"Daten","placeholder":"category"}', 20),
('element.chart', 'datasetColumns',   '{"type":"json","label":"Datensätze","group":"Daten","helpText":"Array: [{\"field\":\"wert\",\"label\":\"Wert\",\"color\":\"#6366f1\"}]"}', 30),
('element.chart', 'options.stacked',  '{"type":"boolean","label":"Gestapelt","group":"Darstellung","defaultValue":false,"dependsOn":{"field":"chartType","value":"bar"}}', 40),
('element.chart', 'options.legend',   '{"type":"boolean","label":"Legende","group":"Darstellung","defaultValue":true}', 50),
('element.chart', 'options.colors',   '{"type":"json","label":"Farben","group":"Darstellung","advanced":true,"helpText":"Array von Hex-Farben"}', 60)
ON CONFLICT (scope, field_key) DO UPDATE SET definition = EXCLUDED.definition, sort_order = EXCLUDED.sort_order;

COMMIT;
