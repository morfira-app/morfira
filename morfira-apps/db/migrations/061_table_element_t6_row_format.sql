-- Migration 061: Table element T6 — conditional row/cell formatting (2026-06-26).
-- Pure config_schema data (coding rule 15): options.rowFormat via the new
-- structured field type `table-row-format` (rule editor RuleListEditor). The cell variant
-- (col.cellFormat) is maintained per column in the column editor — no separate schema field needed.
-- No schema change. See TABLE_ELEMENT_ROADMAP.md (T6) and ADR 0005.
BEGIN;

INSERT INTO app.config_schema (scope, field_key, definition, sort_order) VALUES
('element.table', 'options.rowFormat', '{"type":"table-row-format","label":"Bedingte Zeilen-Formatierung","group":"Darstellung","helpText":"Regeln {field, op, value, style}: trifft eine Regel auf eine Zeile zu, wird ihr Stil angewandt (rot/grün/gelb/blau/grau/fett/durchgestrichen/blass). Mehrere Treffer werden kombiniert. Zell-genaue Regeln je Spalte im Spalten-Editor (Bedingte Formatierung)."}', 125)
ON CONFLICT (scope, field_key) DO UPDATE SET definition = EXCLUDED.definition, sort_order = EXCLUDED.sort_order;

COMMIT;
