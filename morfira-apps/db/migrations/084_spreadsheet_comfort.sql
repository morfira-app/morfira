-- Migration 084: convenience features of the 'spreadsheet' element (ADR 0052, extension stage D):
-- undo/redo (Ctrl+Z/Y), find & replace (Ctrl+F), drag column width — all without a switch —
-- plus the freezable first column as a config_schema option. No editor code (rule 15).
BEGIN;

INSERT INTO app.config_schema (scope, field_key, definition, sort_order) VALUES
('element.spreadsheet', 'freezeFirstColumn', '{"type":"boolean","label":"Erste Spalte fixieren","group":"Raster","defaultValue":false,"helpText":"Hält die erste Datenspalte beim horizontalen Scrollen sichtbar (zusätzlich zu Kopfzeile und Zeilennummern, die immer fixiert sind)."}', 65)
ON CONFLICT (scope, field_key) DO UPDATE SET definition = EXCLUDED.definition, sort_order = EXCLUDED.sort_order;

COMMIT;
