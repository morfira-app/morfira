-- 270_bausteine_fuer_seiten.sql
-- Building blocks for pages (ADR 0457).
--
-- Part 1: `options.layoutMode` of the table gets the mode `fill` — “Volle Breite füllen, nie
-- stauchen” (fill full width, never compress). It measures like »Aus dem Inhalt« and stretches the columns to the element width, but
-- never compresses below it; if space is insufficient, the table scrolls sideways. The previous mode
-- `fitColumns` stays what it is (stretches **and** compresses down to the minimum width) and is now named
-- as it acts: »Auf Elementbreite einpassen« (fit to element width). Stored tables do not change.
--
-- Part 2: `options.labelFormat` of the chart — the label of the axis. Default `auto` formats
-- only if every value is a strict ISO-8601 point in time (granularity from the data); otherwise
-- the axis stays as it was. Placement: slot “Darstellung” (Appearance) after “Farben” (Colors).

BEGIN;

UPDATE app.config_schema
   SET definition = definition
         || jsonb_build_object(
              'options', '[
                {"value":"fitData","label":"Aus dem Inhalt (konstant)"},
                {"value":"fill","label":"Volle Breite füllen, nie stauchen"},
                {"value":"fitColumns","label":"Auf Elementbreite einpassen (staucht)"},
                {"value":"auto","label":"Browser entscheidet (springt beim Filtern)"}
              ]'::jsonb,
              'helpText', 'Bestimmt, wie breit die Spalten werden. »Aus dem Inhalt« misst jede Spalte einmal an ihrem breitesten angezeigten Wert und an ihrer Überschrift und hält die Breite danach fest (Vorgabe): Filtern, Blättern und das Auf- und Zuklappen von Spaltengruppen ändern sie nicht mehr. Die Tabelle ist dann so breit wie ihre Spalten. »Volle Breite füllen, nie stauchen« misst genauso, streckt die Spalten aber auf die Elementbreite; reicht der Platz nicht, bleibt jede Spalte bei ihrem Inhalt und die Tabelle scrollt quer — kein Wert bricht mitten im Wort um. »Auf Elementbreite einpassen« verteilt die Elementbreite proportional auf die Spalten und staucht sie dafür auch bis zur Mindestbreite. »Browser entscheidet« ist das alte Verhalten: Die Breiten werden fortlaufend aus dem sichtbaren Inhalt abgeleitet und ändern sich mit jedem gesetzten Filter. Eine ausdrücklich gesetzte Spaltenbreite und eine vom Nutzer gezogene gelten immer vorrangig.'
            )
 WHERE scope = 'element.table' AND field_key = 'options.layoutMode';

INSERT INTO app.config_schema (scope, field_key, definition, sort_order) VALUES
('element.chart', 'options.labelFormat',
 '{"type":"select","label":"Beschriftung der Achse","group":"Darstellung","rank":"normal","sortOrder":3050,
   "options":[
     {"value":"auto","label":"Automatisch"},
     {"value":"date","label":"Datum"},
     {"value":"datetime","label":"Datum und Uhrzeit"},
     {"value":"time","label":"Uhrzeit"},
     {"value":"none","label":"Unverändert"}
   ],
   "defaultValue":"auto",
   "helpText":"Wie die Werte der Beschriftungsspalte an der Achse und im Tooltip erscheinen. »Automatisch« (Vorgabe) formatiert nur, wenn jeder Wert ein Zeitpunkt in ISO-Schreibweise ist (etwa 2026-11-13T20:00:00Z): Stehen alle auf Mitternacht, zeigt die Achse das Datum, liegen alle innerhalb von zwei Tagen, die Uhrzeit, sonst Datum und Uhrzeit — in der Sprache der Oberfläche. Kategorien wie »2024« oder »Modell 1« und Zahlen bleiben unverändert. »Datum«, »Datum und Uhrzeit« und »Uhrzeit« legen die Form fest; »Unverändert« zeigt die Werte roh."}',
 3050)
ON CONFLICT (scope, field_key) DO UPDATE
  SET definition = EXCLUDED.definition, sort_order = EXCLUDED.sort_order;

COMMIT;
