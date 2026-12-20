-- 193_tabelle_gruppenoptik_und_inhaltsbreite.sql
-- Table: widths from the displayed content, second look of the column groups (ADR 0263).
--
-- Part 1: `options.columnGroupLook` — the group row had exactly one shape (title on the left, small,
-- with ▾/▸ in front). New is »Zentriert« (centered): the title sits in the middle above its columns, as large as the
-- column headings, and a plus/minus button expands and collapses. Without a choice everything stays as it
-- was. Placement: right after the column groups in the “Ordnung” (Order) slot, drawer “Spalten” (Columns).
--
-- Part 2: the help text of `options.layoutMode` describes what »Aus dem Inhalt« (from the content) now does — it
-- measures the displayed values instead of counting characters, and the table is as wide as its
-- columns, so that shown and hidden columns no longer widen the others.

BEGIN;

INSERT INTO app.config_schema (scope, field_key, definition, sort_order) VALUES
('element.table', 'options.columnGroupLook',
 '{"type":"select","label":"Optik der Spaltengruppen","group":"Ordnung","drawer":"Spalten","rank":"normal","sortOrder":4110,
   "dependsOn":{"field":"options.columnGroups","operator":"exists","value":null},
   "options":[
     {"value":"compact","label":"Kompakt (links, mit Pfeil)"},
     {"value":"centered","label":"Zentriert (mit Plus/Minus)"}
   ],
   "helpText":"Wie die Gruppenzeile über den Spaltenköpfen aussieht. »Kompakt« (Vorgabe) setzt den Titel klein und linksbündig, ein Pfeil davor klappt die Gruppe. »Zentriert« stellt den Titel mittig über seine Spalten, in der Größe der Spaltenüberschriften; ein Plus-/Minus-Knopf daneben klappt die Gruppe auf und zu."}',
 4110)
ON CONFLICT (scope, field_key) DO UPDATE
  SET definition = EXCLUDED.definition, sort_order = EXCLUDED.sort_order;

UPDATE app.config_schema
   SET definition = jsonb_set(
         definition,
         '{helpText}',
         to_jsonb('Bestimmt, wie breit die Spalten werden. »Aus dem Inhalt« misst jede Spalte einmal an ihrem breitesten angezeigten Wert und an ihrer Überschrift und hält die Breite danach fest (Vorgabe): Filtern, Blättern und das Auf- und Zuklappen von Spaltengruppen ändern sie nicht mehr. Die Tabelle ist dann so breit wie ihre Spalten. »Volle Breite füllen« streckt die Spalten proportional auf die Elementbreite. »Browser entscheidet« ist das alte Verhalten: Die Breiten werden fortlaufend aus dem sichtbaren Inhalt abgeleitet und ändern sich mit jedem gesetzten Filter. Eine ausdrücklich gesetzte Spaltenbreite und eine vom Nutzer gezogene gelten immer vorrangig.'::text)
       )
 WHERE scope = 'element.table' AND field_key = 'options.layoutMode';

COMMIT;
