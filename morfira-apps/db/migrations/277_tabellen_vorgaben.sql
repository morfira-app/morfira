-- 277_tabellen_vorgaben.sql
-- Table defaults from look generation 2 (ADR 0476).
--
-- From generation 2 (newly created apps, ADR 0474) a table without a setting fills the width
-- (`fill`), shows the pager only with more than one page and puts the column filters behind
-- a button. Every default yields to a setting on the element — for that, two new fields:
--
--   options.filterRow    — »Immer sichtbar« (always visible) or »Hinter einem Knopf« (behind a
--                          button); without a setting by generation.
--   options.pagerAlways  — pager also with one page (in generation 1 anyway).
--
-- Plus the help texts of `options.layoutMode` and `options.pagination`, which used to name a default
-- without a generation. Saved tables do not change.

BEGIN;

UPDATE app.config_schema
   SET definition = definition
         || jsonb_build_object(
              'helpText', 'Bestimmt, wie breit die Spalten werden. »Aus dem Inhalt« misst jede Spalte einmal an ihrem breitesten angezeigten Wert und an ihrer Überschrift und hält die Breite danach fest: Filtern, Blättern und das Auf- und Zuklappen von Spaltengruppen ändern sie nicht mehr. Die Tabelle ist dann so breit wie ihre Spalten. »Volle Breite füllen, nie stauchen« misst genauso, streckt die Spalten aber auf die Elementbreite; reicht der Platz nicht, bleibt jede Spalte bei ihrem Inhalt und die Tabelle scrollt quer — kein Wert bricht mitten im Wort um. In der aktuellen Optik (Optik-Generation 2) bekommen dabei die Textspalten den zusätzlichen Platz, Beträge, Zahlen, Daten und Plaketten bleiben so breit wie ihr Inhalt, und eine leere Tabelle wird nicht breiter als ihr Element. »Auf Elementbreite einpassen« verteilt die Elementbreite proportional auf die Spalten und staucht sie dafür auch bis zur Mindestbreite. »Browser entscheidet« ist das alte Verhalten: Die Breiten werden fortlaufend aus dem sichtbaren Inhalt abgeleitet und ändern sich mit jedem gesetzten Filter. Ohne Angabe gilt »Aus dem Inhalt«, in der aktuellen Optik »Volle Breite füllen«. Eine ausdrücklich gesetzte Spaltenbreite und eine vom Nutzer gezogene gelten immer vorrangig.'
            )
 WHERE scope = 'element.table' AND field_key = 'options.layoutMode';

UPDATE app.config_schema
   SET definition = definition
         || jsonb_build_object(
              'helpText', 'Teilt die Zeilen auf Seiten auf. Aus: alle Zeilen untereinander — bei großen Listen langsam. In der aktuellen Optik (Optik-Generation 2) erscheint die Blätterleiste erst, wenn es mehr als eine Seite gibt; »Blätterleiste immer zeigen« hält sie.'
            )
 WHERE scope = 'element.table' AND field_key = 'options.pagination';

INSERT INTO app.config_schema (scope, field_key, definition, sort_order) VALUES
('element.table', 'options.pagerAlways',
 '{"type":"boolean","label":"Blätterleiste immer zeigen","group":"Ordnung","drawer":"Zeilen","rank":"expert","sortOrder":4045,
   "defaultValue":false,
   "requires":["options.pagination"],
   "dependsOn":{"field":"options.pagination","value":true},
   "helpText":"In der aktuellen Optik (Optik-Generation 2) entfällt die Leiste mit »1–6 von 6« und den Pfeilen, wenn alle Zeilen auf eine Seite passen — Knöpfe im Fuß bleiben stehen. An: Sie steht immer da, wie in der bisherigen Optik."}',
 4045),
('element.table', 'options.filterRow',
 '{"type":"select","label":"Spalten-Filter","group":"Ordnung","drawer":"Zeilen","rank":"normal","sortOrder":4057,
   "options":[
     {"value":"open","label":"Immer sichtbar"},
     {"value":"collapsed","label":"Hinter einem Knopf"}
   ],
   "helpText":"Wo die Filterfelder der Spalten stehen. »Immer sichtbar«: als eigene Zeile unter den Spaltenköpfen. »Hinter einem Knopf«: Die Zeile ist zugeklappt, ein Knopf über der Tabelle öffnet sie und zeigt, wie viele Filter gerade wirken; ein gemerkter Filter öffnet sie von selbst. Ohne Angabe »Immer sichtbar«, in der aktuellen Optik (Optik-Generation 2) hinter dem Knopf."}',
 4057)
ON CONFLICT (scope, field_key) DO UPDATE
  SET definition = EXCLUDED.definition, sort_order = EXCLUDED.sort_order;

COMMIT;
