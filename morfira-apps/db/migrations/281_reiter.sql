-- 281_reiter.sql
-- Tabs: counter, height by content, bar on tablet, selectable from outside (ADR 0483).
--
-- One new field on the element:
--
--   urlKey  — »Name in der Adresse« (name in the address): with it the selected tab is in the anchor of the
--             address (`#<urlKey>=<identifier>`). A link or button with the target `#reiter=maengel` selects
--             the tab on the same page, a link `/app/seite#reiter=maengel` opens the page with
--             it, and reloading keeps it. Works in every look generation (explicitly configured).
--
-- Plus the help text of `tabs`, which names the two new settings per tab (`key`, `count`); they
-- are in the tab's JSON, like `label` and `children`, and need no row of their own.
-- Saved tabs do not change.

BEGIN;

UPDATE app.config_schema
   SET definition = definition
         || jsonb_build_object(
              'helpText', 'Reiter mit ihren Elementen. Im Editor über die Karten pflegen oder Elemente auf der Leinwand in einen Reiter ziehen. Gespeichert als [{"label":"Übersicht","children":[12,13]}] — children sind Element-IDs, in Anzeigereihenfolge. Je Reiter optional: »key« — die Kennung in der Adresse (ohne Angabe die Position ab 1, siehe »Name in der Adresse«); »count« — ein Zähler neben der Beschriftung, true = Zeilen des ersten Elements mit Datenquelle in diesem Reiter, ein Text = Wert aus der Seite wie ${page.elements.kennzahlen.value.offen}. Der Zähler erscheint in der aktuellen Optik (Optik-Generation 2), zeigt auch 0 und lädt für einen nicht geöffneten Reiter nichts nach.'
            )
 WHERE scope = 'element.tabs' AND field_key = 'tabs';

INSERT INTO app.config_schema (scope, field_key, definition, sort_order) VALUES
('element.tabs', 'urlKey',
 '{"type":"text","label":"Name in der Adresse","group":"Verhalten","rank":"normal","sortOrder":5010,
   "placeholder":"reiter",
   "helpText":"Mit einem Namen (Buchstaben, Ziffern, - und _) steht der gewählte Reiter im Anker der Adresse, etwa #reiter=maengel. Ein Verweis oder Knopf mit dem Ziel #reiter=maengel wählt ihn auf derselben Seite, ohne die Seite neu zu laden; ein Verweis /app/seite#reiter=maengel öffnet die Seite mit diesem Reiter, und Neuladen behält ihn. Der Wert ist die Kennung des Reiters (»key«), sonst seine Position ab 1. Ohne Namen bleibt die Wahl auf der Seite."}',
 5010)
ON CONFLICT (scope, field_key) DO UPDATE
  SET definition = EXCLUDED.definition, sort_order = EXCLUDED.sort_order;

COMMIT;
