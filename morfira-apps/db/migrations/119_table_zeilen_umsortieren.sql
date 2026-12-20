-- 119_table_zeilen_umsortieren.sql
-- ADR 0074: reorder rows by dragging, saved via a standard action on the
-- record store (`record_reorder`). Priority and sequence lists so far needed a
-- sort field that someone fills with numbers by hand.
--
-- The interactions are **data** here, not prose (ADR 0072): grouping and
-- virtualization show a different order than the stored one — the handle then disappears
-- at runtime, and the editor says so beforehand.

INSERT INTO app.config_schema (scope, field_key, definition, sort_order) VALUES
('element.table', 'options.rowReorder',
 '{"type":"table-row-reorder","label":"Zeilen umsortieren","group":"Verhalten","advanced":true,
   "conflictsWith":["options.groupBy","options.virtualized"],
   "helpText":"Zeilen per Ziehen (⠿) umsortieren. »Sortierfeld« ist die Spalte, die die Position hält; »Speichern über« die Standard-Aktion »Reihenfolge speichern« (oder eine eigene Aktion). Geschrieben werden nur die Zeilen, deren Position sich wirklich ändert — vorhandene Abstände (10, 20, 30) bleiben erhalten. Der Griff erscheint nur, solange die Tabelle ihre gespeicherte Reihenfolge zeigt: Sortiert der Nutzer nach einer anderen Spalte oder ist gruppiert, verschwindet er."}',
 175)
ON CONFLICT (scope, field_key) DO UPDATE SET definition = EXCLUDED.definition;

-- Reverse direction, so that the hint appears on both fields.
UPDATE app.config_schema
   SET definition = definition || jsonb_build_object('conflictsWith',
         (COALESCE(definition->'conflictsWith', '[]'::jsonb) || '["options.rowReorder"]'::jsonb))
 WHERE scope = 'element.table'
   AND field_key IN ('options.groupBy', 'options.virtualized')
   AND NOT COALESCE(definition->'conflictsWith', '[]'::jsonb) @> '["options.rowReorder"]'::jsonb;
