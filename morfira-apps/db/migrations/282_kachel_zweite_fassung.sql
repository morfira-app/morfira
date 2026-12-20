-- 282_kachel_zweite_fassung.sql
-- Tile, second version: icon, subline, tone, click target; tones on badge, row format and
-- tab counter (ADR 0484).
--
-- New fields on the tile (`kpi`), all optional — a tile without them looks as before:
--
--   icon            — icon before the label (icon choice as on pages). Visible from look generation 2.
--   subtitle        — subline, fixed text; ${row.<column>} inserts values of the data row. In every
--                     generation, single line with ellipsis. Omitted when it repeats the tile number.
--   subtitleColumn  — column of the source whose value is the subline (behind a set text).
--   tone            — neutral / gut / warnung / kritisch / info (good / warning / critical / info); thresholds with »tone« take precedence. From
--                     generation 2: surface tinted and edge (critical, warning), icon square and glyph.
--   url             — click target: page with filter (/app/seite?status=offen), parameter of the same page
--                     (?x=1) or a tab of the same page (#reiter=maengel). In every generation.
--
-- Plus the help texts of `kpi.thresholds` (threshold with »tone«), `metric-group.metrics` (the same fields
-- per metric, plus »formatter« and »thresholds«, which the component already read) and `tabs.tabs` (»countTone«,
-- the tone of the counter), and `table.options.rowFormat` (from generation 2 the colors follow the tones).
-- Saved elements do not change.

BEGIN;

INSERT INTO app.config_schema (scope, field_key, definition, sort_order) VALUES
('element.kpi', 'icon',
 '{"type":"icon","label":"Icon","group":"Inhalt","rank":"normal","sortOrder":1020,
   "helpText":"Icon vor der Beschriftung, auf einem Quadrat in der Farbe des Tons. Sichtbar in der aktuellen Optik (Optik-Generation 2)."}',
 1020),
('element.kpi', 'subtitle',
 '{"type":"token","label":"Unterzeile","group":"Inhalt","rank":"normal","sortOrder":1030,"localizable":true,
   "placeholder":"in ${row.projekte} Projekten",
   "helpText":"Eine Zeile unter der Zahl, die sie einordnet — etwa »in ${row.projekte} Projekten · ältester seit ${row.tage} Tagen«. ${row.<spalte>} setzt Werte der Datenzeile ein. Lange Texte enden mit »…«, der volle Text steht im Hinweis. Wiederholt die Unterzeile die Spalte der Kachelzahl, entfällt sie — eine Kachel zeigt denselben Wert nie zweimal."}',
 1030),
('element.kpi', 'subtitleColumn',
 '{"type":"source-column","label":"Spalte der Unterzeile","group":"Daten","rank":"normal","sortOrder":2030,
   "helpText":"Spalte der Datenquelle, deren Wert als Unterzeile erscheint — hinter einem gesetzten Unterzeilen-Text. Die Spalte der Kachelzahl selbst ist hier ohne Wirkung."}',
 2030),
('element.kpi', 'tone',
 '{"type":"select","label":"Ton","group":"Darstellung","rank":"normal","sortOrder":3050,
   "options":[{"label":"Neutral","value":"neutral"},{"label":"Gut","value":"gut"},{"label":"Warnung","value":"warnung"},{"label":"Kritisch","value":"kritisch"},{"label":"Info","value":"info"}],
   "helpText":"Wie die Zahl zu lesen ist. Kritisch und Warnung tönen die Kachel und setzen links eine Kante, gut und Info färben das Icon-Quadrat; jeder Ton trägt ein Zeichen, nie nur eine Farbe. Schwellenwerte mit »tone« gehen vor. Sichtbar in der aktuellen Optik (Optik-Generation 2)."}',
 3050),
('element.kpi', 'url',
 '{"type":"link-target","label":"Beim Klick öffnen","group":"Verhalten","rank":"normal","sortOrder":5010,
   "placeholder":"/app/seite?status=offen oder #reiter=maengel",
   "helpText":"Macht die ganze Kachel zum Verweis (per Tastatur erreichbar, mit Pfeil). Eine Seite mit Filter: /app/seite?status=offen. Ein Reiter derselben Seite: #<Name in der Adresse>=<Kennung>, etwa #reiter=maengel — wählt ihn ohne Neuladen. ${row.<spalte>} und ${params.<name>} werden eingesetzt. Ohne Ziel bleibt die Kachel ein schlichter Block."}',
 5010)
ON CONFLICT (scope, field_key) DO UPDATE
  SET definition = EXCLUDED.definition, sort_order = EXCLUDED.sort_order;

UPDATE app.config_schema
   SET definition = definition
         || jsonb_build_object(
              'helpText', 'Array: [{"value":0,"tone":"gut"},{"value":1,"tone":"kritisch"}] — es gilt die höchste Schwelle, die der Wert erreicht. »tone« (neutral, gut, warnung, kritisch, info) setzt den Ton der Kachel; »color« (Hexwert) färbt nur die Ziffer und ist die ältere Form.'
            )
 WHERE scope = 'element.kpi' AND field_key = 'thresholds';

UPDATE app.config_schema
   SET definition = definition
         || jsonb_build_object(
              'helpText', 'Array, je Metrik eine Kachel: [{"label":"Umsatz","column":"umsatz","formatter":{"type":"money"}},{"label":"Offen","column":"offen","tone":"warnung","url":"/app/rechnungen?status=offen"}]. Je Metrik: label, column (Pflicht); prefix, suffix; formatter (Zellformat wie in der Tabelle, etwa {"type":"money"}); thresholds ([{"value":1,"tone":"kritisch"}] oder mit »color«); dazu wie an der Kachel icon, subtitle (mit ${row.<spalte>}), subtitleColumn, tone und url (Klickziel).'
            )
 WHERE scope = 'element.metric-group' AND field_key = 'metrics';

UPDATE app.config_schema
   SET definition = definition
         || jsonb_build_object(
              'helpText', 'Reiter mit ihren Elementen. Im Editor über die Karten pflegen oder Elemente auf der Leinwand in einen Reiter ziehen. Gespeichert als [{"label":"Übersicht","children":[12,13]}] — children sind Element-IDs, in Anzeigereihenfolge. Je Reiter optional: »key« — die Kennung in der Adresse (ohne Angabe die Position ab 1, siehe »Name in der Adresse«); »count« — ein Zähler neben der Beschriftung, true = Zeilen des ersten Elements mit Datenquelle in diesem Reiter, ein Text = Wert aus der Seite wie ${page.elements.kennzahlen.value.offen}; »countTone« — der Ton des Zählers (kritisch, warnung, gut, info), solange er mehr als 0 zeigt. Der Zähler erscheint in der aktuellen Optik (Optik-Generation 2), zeigt auch 0 und lädt für einen nicht geöffneten Reiter nichts nach.'
            )
 WHERE scope = 'element.tabs' AND field_key = 'tabs';

UPDATE app.config_schema
   SET definition = definition
         || jsonb_build_object(
              'helpText', 'Regeln {field, op, value, style}: trifft eine Regel auf eine Zeile zu, wird ihr Stil angewandt (rot/grün/gelb/blau/grau/fett/durchgestrichen/blass). Mehrere Treffer werden kombiniert. Zell-genaue Regeln je Spalte im Spalten-Editor (Bedingte Formatierung). In der aktuellen Optik (Optik-Generation 2) tragen die Farben die Töne der Kacheln: rot = kritisch, gelb = Warnung, grün = gut, blau = Info.'
            )
 WHERE scope = 'element.table' AND field_key = 'options.rowFormat';

COMMIT;
