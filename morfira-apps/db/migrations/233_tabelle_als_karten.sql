-- 233_tabelle_als_karten.sql
-- Table: presentation “Als Karten” (as cards) — rows as cards with title, badges, fields and large
-- buttons, for counter, warehouse and construction site (demo finding U16; ADR 0392).
--
-- At the counter of the village shop and on the construction site of the architecture office there were tables with
-- small buttons; the coded comparison agent quite naturally chose cards for the tablet. No new element kind: the cards use data source, columns, formats, row actions
-- and conditions of the table.
--
-- Placement per rule 15l: all in the Darstellung (Appearance) slot, between “Für Tablet” (3025) and the
-- row formatting (3030); the three placement fields in the drawer “Karten” (Cards).

BEGIN;

INSERT INTO app.config_schema (scope, field_key, definition, sort_order) VALUES
('element.table', 'options.cards',
 '{"type":"boolean","label":"Als Karten anzeigen","group":"Darstellung","rank":"normal","sortOrder":3026,"defaultValue":false,"helpText":"Jede Zeile als Karte: Titel, Plaketten, Felder untereinander und die Zeilen-Aktionen als große Knöpfe — für Theke, Lager und Baustelle. In einer schmalen Spalte stehen die Karten untereinander. Spalten-Filter erscheinen nicht; Suche und Filter gehören dann als eigene Elemente über die Liste.","conflictsWith":["options.groupBy","options.detailFields","options.rowReorder","options.serverMode","options.virtualized"]}', 3026),
('element.table', 'options.cardTitle',
 '{"type":"table-field","label":"Karten-Titel","group":"Darstellung","drawer":"Karten","rank":"normal","sortOrder":3027,"dependsOn":{"field":"options.cards","value":true},"helpText":"Die Spalte, die groß oben auf der Karte steht. Ohne Angabe die erste Spalte."}', 3027),
('element.table', 'options.cardBadges',
 '{"type":"table-fields","label":"Karten-Plaketten","group":"Darstellung","drawer":"Karten","rank":"normal","sortOrder":3028,"dependsOn":{"field":"options.cards","value":true},"helpText":"Spalten, die als Plakette oben rechts stehen — Status, Fälligkeit, Menge. Eine Spalte mit dem Format badge oder traffic behält ihre Farben."}', 3028),
('element.table', 'options.cardFields',
 '{"type":"table-fields","label":"Karten-Felder","group":"Darstellung","drawer":"Karten","rank":"normal","sortOrder":3029,"dependsOn":{"field":"options.cards","value":true},"helpText":"Spalten, die als »Bezeichnung: Wert« auf der Karte stehen. Ohne Angabe alle übrigen Spalten."}', 3029)
ON CONFLICT (scope, field_key) DO UPDATE
  SET definition = EXCLUDED.definition, sort_order = EXCLUDED.sort_order;

COMMIT;
