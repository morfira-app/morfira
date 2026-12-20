-- Migration 074: 'spreadsheet' element — editable spreadsheet grid (worksheet).
-- Feature set analogous to the tabulator.js spreadsheet module (range selection, Excel copy/paste,
-- fill handle, keyboard navigation, rows/columns, multiple sheets), but built natively with Tailwind only
-- (ADR 0005: no third-party grid library). Schema-driven element (coding rule 15 /
-- ADR 0002): the config fields live as config_schema rows, the editor generates the form
-- from them. No schema change. Persistence: client-side editable + element value (PageContext)
-- + optional save action (saveActionId, RBAC/audit server-side like ADR 0013).
BEGIN;

INSERT INTO app.config_schema (scope, field_key, definition, sort_order) VALUES
('element.spreadsheet', 'title',          '{"type":"token","label":"Titel","group":"Allgemein","localizable":true}', 10),
('element.spreadsheet', 'editable',       '{"type":"boolean","label":"Editierbar","group":"Allgemein","defaultValue":true}', 20),
('element.spreadsheet', 'rows',           '{"type":"number","label":"Zeilen (leeres Raster)","group":"Raster","defaultValue":20,"helpText":"Anzahl Zeilen, wenn keine Datenquelle/Spalten konfiguriert sind."}', 30),
('element.spreadsheet', 'cols',           '{"type":"number","label":"Spalten (leeres Raster)","group":"Raster","defaultValue":8,"helpText":"Anzahl Spalten, wenn keine Datenquelle/Spalten konfiguriert sind."}', 40),
('element.spreadsheet', 'columnHeaders',  '{"type":"select","label":"Spaltenköpfe","group":"Raster","defaultValue":"fields","options":[{"value":"fields","label":"Feldnamen"},{"value":"letters","label":"Buchstaben (A, B, C …)"}]}', 50),
('element.spreadsheet', 'showRowNumbers', '{"type":"boolean","label":"Zeilennummern","group":"Raster","defaultValue":true}', 60),
('element.spreadsheet', 'allowAddRows',   '{"type":"boolean","label":"Zeilen hinzufügen/löschen","group":"Bearbeiten","defaultValue":true}', 70),
('element.spreadsheet', 'allowAddCols',   '{"type":"boolean","label":"Spalten hinzufügen/löschen","group":"Bearbeiten","defaultValue":true}', 80),
('element.spreadsheet', 'allowAddSheets', '{"type":"boolean","label":"Tabellenblätter anlegen/umbenennen","group":"Bearbeiten","defaultValue":true}', 90),
('element.spreadsheet', 'columns',        '{"type":"json","label":"Spaltendefinition","group":"Raster","advanced":true,"helpText":"Array: [{\"key\":\"name\",\"title\":\"Name\",\"width\":120}] — alternativ zur Ableitung aus der Datenquelle."}', 100),
('element.spreadsheet', 'sheets',         '{"type":"json","label":"Vordefinierte Blätter","group":"Raster","advanced":true,"helpText":"Array: [{\"name\":\"Blatt 1\",\"columns\":[…],\"rows\":[…]}] — überschreibt das Einzelblatt aus der Datenquelle."}', 110),
('element.spreadsheet', 'saveActionId',   '{"type":"number","label":"Speicher-Aktion (ID)","group":"Persistenz","advanced":true,"helpText":"Optionale Aktion, die beim Klick auf „Speichern“ läuft. Bekommt die Blattdaten als Param (siehe Param-Schlüssel)."}', 120),
('element.spreadsheet', 'saveDataParam',  '{"type":"text","label":"Param-Schlüssel der Daten","group":"Persistenz","advanced":true,"defaultValue":"spreadsheet_data","placeholder":"spreadsheet_data","helpText":"Schlüssel, unter dem die serialisierten Blattdaten (JSON-Array) an die Speicher-Aktion übergeben werden (${params.<schlüssel>})."}', 130)
ON CONFLICT (scope, field_key) DO UPDATE SET definition = EXCLUDED.definition, sort_order = EXCLUDED.sort_order;

COMMIT;
