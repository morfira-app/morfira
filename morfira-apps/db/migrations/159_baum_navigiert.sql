-- 159_baum_navigiert.sql
-- The tree navigates (ADR 0191).
--
-- Until now it was purely a display: “Klicks auf Knoten lösen keine Aktion aus” (clicks on nodes
-- trigger no action). In the Knowledge app it therefore sat next to a note list that showed the same
-- notes again, only so that one of them could be opened.
--
-- `itemUrl`: target on a click on an entry with its own row (`${row.<field>}` from the row).
-- `currentValue`: identifier of the open entry, which is highlighted.
--
-- Placement per rule 15l: `itemUrl` into the “Verhalten” (Behavior) slot (5010, first field there),
-- `currentValue` into the “Darstellung” (Appearance) slot after `defaultExpanded` (3020).

BEGIN;

INSERT INTO app.config_schema (scope, field_key, definition, sort_order) VALUES
('element.tree', 'itemUrl',
 '{"type":"token","label":"Beim Klick öffnen","group":"Verhalten","rank":"primary","sortOrder":5010,"placeholder":"?note_id=${row.id}","helpText":"Ziel beim Klick auf einen Eintrag. ${row.<feld>} kommt aus der Zeile; eine Adresse, die mit ? beginnt, bleibt auf der Seite und setzt nur den Parameter. Ordner sind keine Sprungziele. Leer = der Baum ist eine reine Darstellung."}', 5010),
('element.tree', 'currentValue',
 '{"type":"token","label":"Geöffneten Eintrag hervorheben","group":"Darstellung","rank":"normal","sortOrder":3020,"placeholder":"${params.note_id}","helpText":"Kennung des gerade geöffneten Eintrags — verglichen mit dem ID-Feld, im Pfad-Modus mit id."}', 3020)
ON CONFLICT (scope, field_key) DO UPDATE
  SET definition = EXCLUDED.definition, sort_order = EXCLUDED.sort_order;

COMMIT;
