-- Migration 065: Table element T6 — searchable select (editor & header filter) (2026-06-26).
-- Pure config_schema data (coding rule 15): updates the columns help text with the new
-- edit input type `autocomplete` (searchable inline select) and the `searchable` option of the
-- select header filter. Both are maintained in the column editor. No schema change.
-- See TABLE_ELEMENT_ROADMAP.md (T6) and ADR 0005.
BEGIN;

INSERT INTO app.config_schema (scope, field_key, definition, sort_order) VALUES
('element.table', 'columns', '{"type":"table-columns","label":"Spalten","group":"Daten","helpText":"Strukturierter Spalten-Editor: Feld/Titel/Breite/Ausrichtung, Fixiert (links/rechts), Einklapp-Priorität, Formatter mit Parametern, Header-Filter (text|select|number|date; select optional durchsuchbar), Footer-Aggregat (sum|avg|min|max|count), berechnete Spalten (add|subtract|multiply|divide|percent|concat), bedingte Zell-Formatierung und Inline-Edit (Eingabetyp text|number|date|select|autocomplete|checkbox|textarea). »Spalten übernehmen« liest die Felder der SQL-Datenquelle."}', 10)
ON CONFLICT (scope, field_key) DO UPDATE SET definition = EXCLUDED.definition, sort_order = EXCLUDED.sort_order;

COMMIT;
