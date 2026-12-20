-- 166_tabelle_spaltengruppen.sql
-- Column groups with a collapse button (ADR 0203).
--
-- `options.columnGroups` is in the “Ordnung” (Order) slot, drawer “Spalten” (Columns), where column
-- widths, reordering and “Layout merken” (remember layout) are, with which the collapse state is
-- remembered per user.

BEGIN;

INSERT INTO app.config_schema (scope, field_key, definition, sort_order) VALUES
('element.table', 'options.columnGroups',
 '{"type":"table-column-groups","label":"Spaltengruppen","group":"Ordnung","drawer":"Spalten","rank":"normal","sortOrder":4100,"helpText":"Fasst Spalten unter einer gemeinsamen Überschrift zusammen. Über den Spaltenköpfen erscheint eine Gruppenzeile; ihr Knopf (▾/▸) klappt die Gruppe zu und wieder auf. Zugeklappt bleiben die Spalten mit »bleibt sichtbar« stehen — ohne Wahl die erste der Gruppe —, dahinter steht, wie viele verborgen sind. »Anfangs zugeklappt« bestimmt den ersten Eindruck; mit »Layout merken« merkt sich die Tabelle den Zustand je Nutzer. Eine Spalte gehört höchstens einer Gruppe; stehen die Spalten einer Gruppe nicht nebeneinander, teilt sich ihre Überschrift."}', 4100)
ON CONFLICT (scope, field_key) DO UPDATE
  SET definition = EXCLUDED.definition, sort_order = EXCLUDED.sort_order;

COMMIT;
