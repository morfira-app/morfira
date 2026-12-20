-- Migration 082: formats/styles/validation of the 'spreadsheet' element (ADR 0050, extension stage B).
-- Number formats per column (Intl: number/currency/percent/date), cell styles (bold/italic/alignment/
-- curated tones) via the toolbar, declarative conditional formatting and column validation
-- (flags, never blocks). Only config_schema rows — no editor code (rule 15 / ADR 0002).
BEGIN;

INSERT INTO app.config_schema (scope, field_key, definition, sort_order) VALUES
('element.spreadsheet', 'showFormatToolbar', '{"type":"boolean","label":"Format-Werkzeuge","group":"Bearbeiten","defaultValue":true,"helpText":"Fett/Kursiv, Ausrichtung, Zellfarbe und Spaltenformat in der Toolbar (nur wenn editierbar)."}', 96),
('element.spreadsheet', 'conditionalFormats', '{"type":"json","label":"Bedingte Formatierung","group":"Raster","advanced":true,"helpText":"Regeln: [{\"column\":\"betrag\",\"op\":\"gt\",\"value\":100,\"tone\":\"red\"}] — op: gt|lt|eq|contains|empty|notEmpty; tone: red|green|amber|blue; ohne column gilt die Regel für alle Spalten. Die erste zutreffende Regel färbt die Zelle."}', 115)
ON CONFLICT (scope, field_key) DO UPDATE SET definition = EXCLUDED.definition, sort_order = EXCLUDED.sort_order;

-- The column definition can now carry format/type/options — update the helpText.
UPDATE app.config_schema
SET definition = jsonb_set(definition, '{helpText}', to_jsonb('Array: [{"key":"name","title":"Name","width":120,"format":"currency","type":"number"}] — format: number|currency|percent|date (Anzeige); type: text|number|date|select (+options: [..]) markiert unpassende Werte. Alternativ zur Ableitung aus der Datenquelle.'::text))
WHERE scope = 'element.spreadsheet' AND field_key = 'columns';

COMMIT;
