-- Migration 032: Table element T5 — grouping, detail, export & persistence (2026-06-12).
-- Pure config_schema data: grouping (groupBy/groupStartOpen), expandable
-- detail rows (detailFields), export extension (JSON, formatted values, file name with
-- tokens; XLSX runs through an excel_export action as a header action, ADR 0014),
-- layout persistence in the browser (localStorage per element) and the pendingParams message.
-- No schema change. See TABLE_ELEMENT_ROADMAP.md (T5) and ADR 0005.
BEGIN;

INSERT INTO app.config_schema (scope, field_key, definition, sort_order) VALUES
('element.table', 'options.groupBy',         '{"type":"text","label":"Gruppieren nach","group":"Darstellung","helpText":"Spalten-Feld; gruppiert Zeilen zu auf-/zuklappbaren Gruppen mit Aggregaten (deaktiviert die Paginierung)."}', 120),
('element.table', 'options.groupStartOpen',  '{"type":"boolean","label":"Gruppen anfangs offen","group":"Darstellung","defaultValue":true,"dependsOn":{"field":"options.groupBy","value":""}}', 130),
('element.table', 'options.detailFields',    '{"type":"json","label":"Detail-Felder","group":"Darstellung","advanced":true,"helpText":"Array von Feldnamen: Zeilen erhalten eine ▸-Spalte und klappen zu einer Detail-Ansicht dieser Felder auf."}', 140),
('element.table', 'options.exportJson',      '{"type":"boolean","label":"JSON-Export","group":"Verhalten","defaultValue":false,"advanced":true}', 150),
('element.table', 'options.exportFormatted', '{"type":"boolean","label":"Export formatiert","group":"Verhalten","defaultValue":false,"advanced":true,"helpText":"money/datetime-Spalten formatiert exportieren statt Rohwerte."}', 160),
('element.table', 'options.exportFileName',  '{"type":"token","label":"Export-Dateiname","group":"Verhalten","advanced":true,"helpText":"Ohne Endung; ${...}-Tokens erlaubt, z. B. bestellungen-${sys.TODAY}."}', 170),
('element.table', 'options.layoutPersist',   '{"type":"boolean","label":"Layout merken","group":"Verhalten","defaultValue":false,"helpText":"Speichert Sortierung und ausgeblendete Spalten je Nutzer im Browser (localStorage) und zeigt ein Spalten-Menü in der Toolbar."}', 180),
('element.table', 'options.pendingParams',   '{"type":"json","label":"Pflicht-Parameter","group":"Daten","advanced":true,"helpText":"Array von Token-Pfaden (z. B. [\"params.STANDORT\"]): solange einer leer ist, zeigt die Tabelle die Meldung statt Daten."}', 190),
('element.table', 'options.pendingParamsMessage', '{"type":"text","label":"Meldung bei fehlenden Parametern","group":"Daten","advanced":true,"localizable":true,"dependsOn":{"field":"options.pendingParams","value":""}}', 200)
ON CONFLICT (scope, field_key) DO UPDATE SET definition = EXCLUDED.definition, sort_order = EXCLUDED.sort_order;

COMMIT;
