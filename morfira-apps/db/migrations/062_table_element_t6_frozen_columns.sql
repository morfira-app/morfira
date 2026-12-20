-- Migration 062: Table element T6 — freezable columns (frozen) (2026-06-26).
-- Pure config_schema data (coding rule 15): options.frozenActions freezes the actions column
-- on the right. Freezing individual data columns (col.frozen left/right) is maintained per column in the
-- column editor (dropdown “Fixiert” (frozen)) — no separate config_schema field needed.
-- No schema change. See TABLE_ELEMENT_ROADMAP.md (T6) and ADR 0005.
BEGIN;

INSERT INTO app.config_schema (scope, field_key, definition, sort_order) VALUES
('element.table', 'options.frozenActions', '{"type":"boolean","label":"Aktions-Spalte fixieren","group":"Aktionen","defaultValue":false,"advanced":true,"helpText":"Hält die Zeilen-Aktions-Spalte beim horizontalen Scrollen am rechten Rand sichtbar. Daten-Spalten werden je Spalte im Spalten-Editor (Fixiert: links/rechts) fixiert."}', 95)
ON CONFLICT (scope, field_key) DO UPDATE SET definition = EXCLUDED.definition, sort_order = EXCLUDED.sort_order;

COMMIT;
