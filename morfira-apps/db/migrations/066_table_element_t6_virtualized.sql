-- Migration 066: Table element T6 — row virtualization (2026-06-26).
-- Pure config_schema data (coding rule 15): options.virtualized renders only the visible row window
-- for large data sets (via @tanstack/react-virtual). Rules out
-- pagination, grouping and detail rows. No schema change.
-- See TABLE_ELEMENT_ROADMAP.md (T6) and ADR 0005.
BEGIN;

INSERT INTO app.config_schema (scope, field_key, definition, sort_order) VALUES
('element.table', 'options.virtualized', '{"type":"boolean","label":"Virtualisiert","group":"Verhalten","defaultValue":false,"advanced":true,"helpText":"Rendert bei sehr vielen Zeilen nur das sichtbare Fenster (flüssiges Scrollen). Deaktiviert Paginierung, Gruppierung und Detail-Zeilen."}', 155)
ON CONFLICT (scope, field_key) DO UPDATE SET definition = EXCLUDED.definition, sort_order = EXCLUDED.sort_order;

COMMIT;
