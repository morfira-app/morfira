-- Migration 016: config_schema seed data for the extended element set.
-- Pure data — no renderer/editor code
-- (plugin architecture, coding rule 15). The editor generates the forms from here.
--
-- Groups: Content (markdown, image, json, tabs, detail-card),
-- Input (date-range, file-upload, transfer-list),
-- Viz-light (sparkline, metric-group, comparison, pivot-table, timeline, tree),
-- Viz-heavy (kanban, calendar, swimlane, sankey).
BEGIN;

-- ── Content ────────────────────────────────────────────────────────────────────

-- element.markdown
INSERT INTO app.config_schema (scope, field_key, definition, sort_order) VALUES
('element.markdown', 'content',      '{"type":"token","label":"Markdown-Inhalt","group":"Daten","multiline":true,"localizable":true,"helpText":"Markdown-Text. Tokens ${…} werden aufgelöst."}', 10),
('element.markdown', 'sourceColumn', '{"type":"text","label":"Quellspalte","group":"Daten","advanced":true,"helpText":"Wenn gesetzt, kommt der Markdown-Text aus dieser Spalte der ersten Datenzeile."}', 20)
ON CONFLICT (scope, field_key) DO UPDATE SET definition = EXCLUDED.definition, sort_order = EXCLUDED.sort_order;

-- element.image
INSERT INTO app.config_schema (scope, field_key, definition, sort_order) VALUES
('element.image', 'src',          '{"type":"token","label":"Bild-URL","group":"Daten","placeholder":"https://… oder /pfad"}', 10),
('element.image', 'sourceColumn', '{"type":"text","label":"Quellspalte","group":"Daten","advanced":true,"helpText":"Wenn gesetzt, kommt die URL aus dieser Spalte der ersten Datenzeile."}', 20),
('element.image', 'alt',          '{"type":"token","label":"Alternativtext","group":"Allgemein","localizable":true}', 30),
('element.image', 'fit',          '{"type":"select","label":"Skalierung","group":"Darstellung","defaultValue":"contain","options":[{"value":"contain","label":"Einpassen"},{"value":"cover","label":"Füllen (beschneiden)"},{"value":"fill","label":"Verzerren"},{"value":"none","label":"Original"}]}', 40),
('element.image', 'rounded',      '{"type":"boolean","label":"Abgerundete Ecken","group":"Darstellung","defaultValue":false}', 50),
('element.image', 'link',         '{"type":"token","label":"Verlinkung","group":"Verhalten","advanced":true,"placeholder":"https://…"}', 60)
ON CONFLICT (scope, field_key) DO UPDATE SET definition = EXCLUDED.definition, sort_order = EXCLUDED.sort_order;

-- element.json
INSERT INTO app.config_schema (scope, field_key, definition, sort_order) VALUES
('element.json', 'source',    '{"type":"select","label":"Quelle","group":"Daten","defaultValue":"rows","options":[{"value":"rows","label":"Alle Zeilen"},{"value":"first-row","label":"Erste Zeile"}]}', 10),
('element.json', 'collapsed', '{"type":"boolean","label":"Eingeklappt starten","group":"Darstellung","defaultValue":false}', 20)
ON CONFLICT (scope, field_key) DO UPDATE SET definition = EXCLUDED.definition, sort_order = EXCLUDED.sort_order;

-- element.tabs
INSERT INTO app.config_schema (scope, field_key, definition, sort_order) VALUES
('element.tabs', 'tabs', '{"type":"json","label":"Reiter","group":"Inhalt","helpText":"Array: [{\"label\":\"Übersicht\",\"children\":[12,13]}]. children = Element-IDs."}', 10)
ON CONFLICT (scope, field_key) DO UPDATE SET definition = EXCLUDED.definition, sort_order = EXCLUDED.sort_order;

-- element.detail-card
INSERT INTO app.config_schema (scope, field_key, definition, sort_order) VALUES
('element.detail-card', 'title',    '{"type":"token","label":"Titel","group":"Allgemein","localizable":true}', 10),
('element.detail-card', 'fields',   '{"type":"json","label":"Felder","group":"Daten","helpText":"Array: [{\"column\":\"name\",\"label\":\"Name\"}]. Leer = alle Spalten der Zeile."}', 20),
('element.detail-card', 'rowIndex', '{"type":"number","label":"Datenzeile (Index)","group":"Daten","defaultValue":0,"advanced":true}', 30)
ON CONFLICT (scope, field_key) DO UPDATE SET definition = EXCLUDED.definition, sort_order = EXCLUDED.sort_order;

-- ── Input ────────────────────────────────────────────────────────────────────

-- element.date-range
INSERT INTO app.config_schema (scope, field_key, definition, sort_order) VALUES
('element.date-range', 'label',       '{"type":"token","label":"Beschriftung","group":"Allgemein","localizable":true}', 10),
('element.date-range', 'defaultFrom', '{"type":"token","label":"Standard von","group":"Daten","advanced":true,"placeholder":"${sys.TODAY}"}', 20),
('element.date-range', 'defaultTo',   '{"type":"token","label":"Standard bis","group":"Daten","advanced":true,"placeholder":"${sys.TODAY}"}', 30),
('element.date-range', 'required',    '{"type":"boolean","label":"Pflichtfeld","group":"Verhalten","defaultValue":false}', 40),
('element.date-range', 'autoApply',   '{"type":"boolean","label":"Sofort anwenden","group":"Verhalten","defaultValue":true,"helpText":"Lädt abhängige Elemente sofort neu (außerhalb eines Formulars)."}', 50),
('element.date-range', 'helpText',    '{"type":"token","label":"Hilfetext","group":"Allgemein","localizable":true,"advanced":true}', 60)
ON CONFLICT (scope, field_key) DO UPDATE SET definition = EXCLUDED.definition, sort_order = EXCLUDED.sort_order;

-- element.file-upload
INSERT INTO app.config_schema (scope, field_key, definition, sort_order) VALUES
('element.file-upload', 'label',     '{"type":"token","label":"Beschriftung","group":"Allgemein","localizable":true}', 10),
('element.file-upload', 'accept',    '{"type":"text","label":"Akzeptierte Typen","group":"Verhalten","placeholder":".csv,image/*"}', 20),
('element.file-upload', 'maxSizeMb', '{"type":"number","label":"Max. Größe (MB)","group":"Verhalten","defaultValue":5}', 30),
('element.file-upload', 'helpText',  '{"type":"token","label":"Hilfetext","group":"Allgemein","localizable":true,"advanced":true}', 40)
ON CONFLICT (scope, field_key) DO UPDATE SET definition = EXCLUDED.definition, sort_order = EXCLUDED.sort_order;

-- element.transfer-list
INSERT INTO app.config_schema (scope, field_key, definition, sort_order) VALUES
('element.transfer-list', 'label',           '{"type":"token","label":"Beschriftung","group":"Allgemein","localizable":true}', 10),
('element.transfer-list', 'staticData',      '{"type":"json","label":"Statische Optionen","group":"Daten","helpText":"Array: [{\"value\":\"a\",\"label\":\"A\"}]. Leer = aus SQL-Datenquelle (value/label)."}', 20),
('element.transfer-list', 'defaultSelected', '{"type":"json","label":"Vorausgewählt","group":"Daten","advanced":true,"helpText":"Array von Werten, z.B. [\"a\",\"b\"]."}', 30),
('element.transfer-list', 'availableTitle',  '{"type":"token","label":"Titel ''Verfügbar''","group":"Darstellung","localizable":true,"advanced":true}', 40),
('element.transfer-list', 'selectedTitle',   '{"type":"token","label":"Titel ''Ausgewählt''","group":"Darstellung","localizable":true,"advanced":true}', 50),
('element.transfer-list', 'helpText',        '{"type":"token","label":"Hilfetext","group":"Allgemein","localizable":true,"advanced":true}', 60)
ON CONFLICT (scope, field_key) DO UPDATE SET definition = EXCLUDED.definition, sort_order = EXCLUDED.sort_order;

-- ── Viz-light ────────────────────────────────────────────────────────────────

-- element.sparkline
INSERT INTO app.config_schema (scope, field_key, definition, sort_order) VALUES
('element.sparkline', 'label',       '{"type":"token","label":"Beschriftung","group":"Allgemein","localizable":true}', 10),
('element.sparkline', 'valueColumn', '{"type":"text","label":"Wertespalte","group":"Daten","defaultValue":"value","placeholder":"value"}', 20),
('element.sparkline', 'variant',     '{"type":"select","label":"Stil","group":"Darstellung","defaultValue":"line","options":[{"value":"line","label":"Linie"},{"value":"area","label":"Fläche"}]}', 30),
('element.sparkline', 'color',       '{"type":"color","label":"Farbe","group":"Darstellung"}', 40),
('element.sparkline', 'showLast',    '{"type":"boolean","label":"Letzten Wert zeigen","group":"Darstellung","defaultValue":true}', 50)
ON CONFLICT (scope, field_key) DO UPDATE SET definition = EXCLUDED.definition, sort_order = EXCLUDED.sort_order;

-- element.metric-group
INSERT INTO app.config_schema (scope, field_key, definition, sort_order) VALUES
('element.metric-group', 'metrics',  '{"type":"json","label":"Metriken","group":"Daten","helpText":"Array: [{\"label\":\"Umsatz\",\"column\":\"revenue\",\"suffix\":\" €\"}]."}', 10),
('element.metric-group', 'columns',  '{"type":"number","label":"Spalten","group":"Darstellung","defaultValue":4}', 20),
('element.metric-group', 'rowIndex', '{"type":"number","label":"Datenzeile (Index)","group":"Daten","defaultValue":0,"advanced":true}', 30)
ON CONFLICT (scope, field_key) DO UPDATE SET definition = EXCLUDED.definition, sort_order = EXCLUDED.sort_order;

-- element.comparison
INSERT INTO app.config_schema (scope, field_key, definition, sort_order) VALUES
('element.comparison', 'label',          '{"type":"token","label":"Beschriftung","group":"Allgemein","localizable":true}', 10),
('element.comparison', 'currentColumn',  '{"type":"text","label":"Aktuell-Spalte","group":"Daten","defaultValue":"current","placeholder":"current"}', 20),
('element.comparison', 'previousColumn', '{"type":"text","label":"Vorher-Spalte","group":"Daten","defaultValue":"previous","placeholder":"previous"}', 30),
('element.comparison', 'prefix',         '{"type":"text","label":"Präfix","group":"Darstellung","advanced":true}', 40),
('element.comparison', 'suffix',         '{"type":"text","label":"Suffix","group":"Darstellung","advanced":true,"placeholder":" €"}', 50),
('element.comparison', 'deltaFormat',    '{"type":"select","label":"Delta-Format","group":"Darstellung","defaultValue":"percent","options":[{"value":"percent","label":"Prozent"},{"value":"absolute","label":"Absolut"}]}', 60),
('element.comparison', 'invert',         '{"type":"boolean","label":"Niedriger = besser","group":"Darstellung","defaultValue":false,"advanced":true}', 70)
ON CONFLICT (scope, field_key) DO UPDATE SET definition = EXCLUDED.definition, sort_order = EXCLUDED.sort_order;

-- element.pivot-table
INSERT INTO app.config_schema (scope, field_key, definition, sort_order) VALUES
('element.pivot-table', 'rowField',   '{"type":"text","label":"Zeilenfeld","group":"Daten","placeholder":"region"}', 10),
('element.pivot-table', 'colField',   '{"type":"text","label":"Spaltenfeld","group":"Daten","placeholder":"month"}', 20),
('element.pivot-table', 'valueField', '{"type":"text","label":"Wertfeld","group":"Daten","placeholder":"amount","helpText":"Leer bei Aggregat ''Anzahl''."}', 30),
('element.pivot-table', 'agg',        '{"type":"select","label":"Aggregat","group":"Daten","defaultValue":"sum","options":[{"value":"sum","label":"Summe"},{"value":"count","label":"Anzahl"},{"value":"avg","label":"Durchschnitt"},{"value":"min","label":"Minimum"},{"value":"max","label":"Maximum"}]}', 40),
('element.pivot-table', 'showTotal',  '{"type":"boolean","label":"Summenspalte","group":"Darstellung","defaultValue":true}', 50)
ON CONFLICT (scope, field_key) DO UPDATE SET definition = EXCLUDED.definition, sort_order = EXCLUDED.sort_order;

-- element.timeline
INSERT INTO app.config_schema (scope, field_key, definition, sort_order) VALUES
('element.timeline', 'dateColumn',        '{"type":"text","label":"Datumsspalte","group":"Daten","placeholder":"created_at"}', 10),
('element.timeline', 'titleColumn',       '{"type":"text","label":"Titelspalte","group":"Daten","defaultValue":"title","placeholder":"title"}', 20),
('element.timeline', 'descriptionColumn', '{"type":"text","label":"Beschreibungsspalte","group":"Daten","advanced":true}', 30),
('element.timeline', 'colorColumn',       '{"type":"text","label":"Farbspalte","group":"Darstellung","advanced":true,"helpText":"Spalte mit einer CSS-Farbe je Eintrag."}', 40)
ON CONFLICT (scope, field_key) DO UPDATE SET definition = EXCLUDED.definition, sort_order = EXCLUDED.sort_order;

-- element.tree
INSERT INTO app.config_schema (scope, field_key, definition, sort_order) VALUES
('element.tree', 'idField',         '{"type":"text","label":"ID-Feld","group":"Daten","placeholder":"id"}', 10),
('element.tree', 'parentField',     '{"type":"text","label":"Eltern-Feld","group":"Daten","defaultValue":"parent_id","placeholder":"parent_id"}', 20),
('element.tree', 'labelField',      '{"type":"text","label":"Beschriftungs-Feld","group":"Daten","placeholder":"name"}', 30),
('element.tree', 'defaultExpanded', '{"type":"boolean","label":"Aufgeklappt starten","group":"Darstellung","defaultValue":true}', 40)
ON CONFLICT (scope, field_key) DO UPDATE SET definition = EXCLUDED.definition, sort_order = EXCLUDED.sort_order;

-- ── Viz-heavy ────────────────────────────────────────────────────────────────

-- element.kanban
INSERT INTO app.config_schema (scope, field_key, definition, sort_order) VALUES
('element.kanban', 'groupColumn',       '{"type":"text","label":"Gruppierungs-Spalte","group":"Daten","defaultValue":"status","placeholder":"status"}', 10),
('element.kanban', 'titleColumn',       '{"type":"text","label":"Titelspalte","group":"Daten","defaultValue":"title","placeholder":"title"}', 20),
('element.kanban', 'descriptionColumn', '{"type":"text","label":"Beschreibungsspalte","group":"Daten","advanced":true}', 30),
('element.kanban', 'colorColumn',       '{"type":"text","label":"Farbspalte","group":"Darstellung","advanced":true}', 40),
('element.kanban', 'columns',           '{"type":"json","label":"Spalten-Reihenfolge","group":"Darstellung","advanced":true,"helpText":"Array von Spaltenwerten, z.B. [\"Offen\",\"In Arbeit\",\"Fertig\"]. Leer = aus Daten."}', 50)
ON CONFLICT (scope, field_key) DO UPDATE SET definition = EXCLUDED.definition, sort_order = EXCLUDED.sort_order;

-- element.calendar
INSERT INTO app.config_schema (scope, field_key, definition, sort_order) VALUES
('element.calendar', 'dateColumn',  '{"type":"text","label":"Datumsspalte","group":"Daten","defaultValue":"date","placeholder":"date"}', 10),
('element.calendar', 'titleColumn', '{"type":"text","label":"Titelspalte","group":"Daten","defaultValue":"title","placeholder":"title"}', 20),
('element.calendar', 'colorColumn', '{"type":"text","label":"Farbspalte","group":"Darstellung","advanced":true}', 30)
ON CONFLICT (scope, field_key) DO UPDATE SET definition = EXCLUDED.definition, sort_order = EXCLUDED.sort_order;

-- element.swimlane
INSERT INTO app.config_schema (scope, field_key, definition, sort_order) VALUES
('element.swimlane', 'laneColumn',  '{"type":"text","label":"Lane-Spalte","group":"Daten","defaultValue":"lane","placeholder":"lane"}', 10),
('element.swimlane', 'stageColumn', '{"type":"text","label":"Stage-Spalte","group":"Daten","defaultValue":"stage","placeholder":"stage"}', 20),
('element.swimlane', 'titleColumn', '{"type":"text","label":"Titelspalte","group":"Daten","defaultValue":"title","placeholder":"title"}', 30),
('element.swimlane', 'colorColumn', '{"type":"text","label":"Farbspalte","group":"Darstellung","advanced":true}', 40),
('element.swimlane', 'stages',      '{"type":"json","label":"Stage-Reihenfolge","group":"Darstellung","advanced":true,"helpText":"Array von Stage-Werten. Leer = aus Daten."}', 50)
ON CONFLICT (scope, field_key) DO UPDATE SET definition = EXCLUDED.definition, sort_order = EXCLUDED.sort_order;

-- element.sankey
INSERT INTO app.config_schema (scope, field_key, definition, sort_order) VALUES
('element.sankey', 'sourceColumn', '{"type":"text","label":"Quell-Spalte","group":"Daten","defaultValue":"source","placeholder":"source"}', 10),
('element.sankey', 'targetColumn', '{"type":"text","label":"Ziel-Spalte","group":"Daten","defaultValue":"target","placeholder":"target"}', 20),
('element.sankey', 'valueColumn',  '{"type":"text","label":"Wert-Spalte","group":"Daten","placeholder":"value","helpText":"Leer = jeder Fluss zählt als 1."}', 30),
('element.sankey', 'color',        '{"type":"color","label":"Farbe","group":"Darstellung"}', 40)
ON CONFLICT (scope, field_key) DO UPDATE SET definition = EXCLUDED.definition, sort_order = EXCLUDED.sort_order;

COMMIT;
