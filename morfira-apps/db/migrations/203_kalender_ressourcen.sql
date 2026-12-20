-- 203_kalender_ressourcen.sql
-- Calendar: week and resource view (ADR 0303, roofer demo D24).
--
-- For scheduling the view “who works when” was missing: crews as rows, days as columns.
-- Four properties:
--   - `view` (slot “Darstellung” (Appearance)): view on opening — month (default), week, resources. It can be
--     switched in the element.
--   - `resourceColumn` (slot “Daten” (Data)): the column whose value is the resource.
--   - `resourceCollection` (slot “Daten” (Data), expert): table of the data model whose field names the
--     resources as choice values — unnecessary with a `record` source.
--   - `resourceColors` (slot “Darstellung” (Appearance), expert): color per resource, otherwise a fixed palette.
-- Existing calendars do not change as a result (default month, without a resource column).

BEGIN;

INSERT INTO app.config_schema (scope, field_key, definition, sort_order) VALUES
('element.calendar', 'view',
 '{"type":"select","label":"Ansicht","group":"Darstellung","rank":"normal","sortOrder":3005,
   "defaultValue":"month",
   "options":[
     {"value":"month","label":"Monat"},
     {"value":"week","label":"Woche"},
     {"value":"resources","label":"Ressourcen"}
   ],
   "helpText":"Ansicht beim Öffnen. „Ressourcen“ zeigt je Ressource (Kolonne, Mitarbeiter, Gerät) eine Zeile mit den Tagen der Woche und braucht die Ressourcenspalte. Im Kalender lässt sich jederzeit umschalten."}',
 3005),
('element.calendar', 'resourceColumn',
 '{"type":"text","label":"Ressourcenspalte","group":"Daten","rank":"normal","sortOrder":2017,
   "placeholder":"kolonne",
   "helpText":"Spalte, deren Wert die Ressource eines Termins ist – etwa die Kolonne. Dann gibt es die Ansicht „Ressourcen“, und jeder Termin bekommt die Farbe seiner Ressource, wenn keine Farbspalte gesetzt ist. Termine ohne Wert stehen in einer eigenen Zeile „ohne Zuordnung“."}',
 2017),
('element.calendar', 'resourceCollection',
 '{"type":"text","label":"Ressourcen aus Tabelle","group":"Daten","rank":"expert","sortOrder":2018,
   "placeholder":"auftraege",
   "helpText":"Tabelle des Datenmodells, deren gleichnamiges Feld die Ressourcen als Auswahlwerte nennt. So erscheinen auch Ressourcen ohne Termin als Zeile. Bei einer Datenquelle vom Typ „Datensätze“ ist es deren Tabelle; leer = nur die Werte, die in den Terminen vorkommen."}',
 2018),
('element.calendar', 'resourceColors',
 '{"type":"json","label":"Farbe je Ressource","group":"Darstellung","rank":"expert","sortOrder":3020,
   "placeholder":"{\"Kolonne 1\": \"#2563eb\"}",
   "helpText":"Feste Farben je Ressource als Zuordnung Wert → Farbe. Ohne Angabe nimmt der Kalender eine feste Palette in der Reihenfolge der Ressourcen. Eine Farbspalte der Datenquelle hat Vorrang."}',
 3020)
ON CONFLICT (scope, field_key) DO UPDATE
  SET definition = EXCLUDED.definition, sort_order = EXCLUDED.sort_order;

COMMIT;
