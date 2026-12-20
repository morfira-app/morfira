-- Migration 064: Table element T6 — responsive column collapsing (2026-06-26).
-- Pure config_schema data (coding rule 15): options.responsive enables collapsing
-- low-priority columns into a detail row. The collapse priority per column
-- (col.responsivePriority) is maintained in the column editor. No schema change.
-- See TABLE_ELEMENT_ROADMAP.md (T6) and ADR 0005.
BEGIN;

INSERT INTO app.config_schema (scope, field_key, definition, sort_order) VALUES
('element.table', 'options.responsive', '{"type":"boolean","label":"Responsiv einklappen","group":"Darstellung","defaultValue":false,"helpText":"Ist die Tabelle zu schmal, klappen Spalten mit gesetzter Einklapp-Priorität (Spalten-Editor) in eine aufklappbare Detailzeile ein — höchste Priorität zuerst. Nicht mit den Detail-Feldern kombinieren (zwei Aufklapp-Spalten)."}', 145)
ON CONFLICT (scope, field_key) DO UPDATE SET definition = EXCLUDED.definition, sort_order = EXCLUDED.sort_order;

COMMIT;
