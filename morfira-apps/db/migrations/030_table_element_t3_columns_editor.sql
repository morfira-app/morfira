-- Migration 030: Table element T3 — column editor in the ConfigForm (2026-06-12).
-- Pure config_schema data: element.table/columns switches from the raw JSON field to the
-- new generic field type "table-columns" (structured column editor including
-- formatter parameters, filter/footer/computed and “Spalten aus Datenquelle übernehmen” (adopt columns from data source)).
-- No schema change. See TABLE_ELEMENT_ROADMAP.md (T3) and ADR 0005.
BEGIN;

INSERT INTO app.config_schema (scope, field_key, definition, sort_order) VALUES
('element.table', 'columns', '{"type":"table-columns","label":"Spalten","group":"Daten","helpText":"Strukturierter Spalten-Editor: Feld/Titel/Breite/Ausrichtung, Formatter mit Parametern, Header-Filter (text|select|number|date), Footer-Aggregat (sum|avg|min|max|count) und berechnete Spalten (add|subtract|multiply|divide|percent|concat). »Spalten übernehmen« liest die Felder der SQL-Datenquelle."}', 10)
ON CONFLICT (scope, field_key) DO UPDATE SET definition = EXCLUDED.definition, sort_order = EXCLUDED.sort_order;

COMMIT;
