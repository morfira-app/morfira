-- 192_tabelle_abhaengige_filter.sql
-- Dependent header filters of the table (ADR 0260).
--
-- `options.dependentFilters` is in the “Ordnung” (Order) slot, drawer “Zeilen” (Rows) — where it is determined
-- which rows appear in which order. The other parts of ADR 0260 (filter row,
-- uniform filter background, multi-select as dropdown, collapsed look tiles) are
-- pure presentation and need no migration; the help text of the look follows.

BEGIN;

INSERT INTO app.config_schema (scope, field_key, definition, sort_order) VALUES
('element.table', 'options.dependentFilters',
 '{"type":"boolean","label":"Filter voneinander abhängig","group":"Ordnung","drawer":"Zeilen","rank":"normal","sortOrder":4055,"helpText":"Die Auswahl-Filter (Auswahl, Mehrfachauswahl) bieten nur noch Werte an, die es unter den übrigen gesetzten Filtern gibt: Ist unter »Kategorie« »Musik« gewählt, zeigt der Filter unter »Disk« nur die Träger, auf denen es Musik gibt. Der eigene Filter zählt dabei nicht mit, und Gewähltes bleibt immer in der Liste — so lässt sich jede Wahl wieder lockern. Ohne Häkchen zeigt jeder Filter alle Werte."}', 4055)
ON CONFLICT (scope, field_key) DO UPDATE
  SET definition = EXCLUDED.definition, sort_order = EXCLUDED.sort_order;

COMMIT;
