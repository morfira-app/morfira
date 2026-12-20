-- 244_tablet_kalender_und_filter.sql
-- “Für Tablet” (for tablet) for the calendar and the filter fields in the table header (physio demo PH9, U34; ADR 0410).
--
-- On the tablet in the treatment room “Zurück”, “Weiter”, “Heute” (back, next, today) of the calendar measured 24–32 px; it had no option
-- for finger size. The filter fields in the table header stayed 24 px
-- high with `options.touch`, while buttons and arrows of the table grew. The assistant reported both correctly as a
-- platform measure — it could not fix it.
--
-- Placement per rule 15l: touch  Darstellung (Appearance)  3030 normal

BEGIN;

INSERT INTO app.config_schema (scope, field_key, definition, sort_order) VALUES
('element.calendar', 'touch',
 '{"type":"boolean","label":"Für Tablet (große Knöpfe)","group":"Darstellung","rank":"normal","sortOrder":3030,"defaultValue":false,"helpText":"Zurück, Weiter, Heute und die Wahl der Ansicht als große Knöpfe (mindestens 44 px, wie es Finger brauchen) — für den Kalender am Tablet."}', 3030)
ON CONFLICT (scope, field_key) DO UPDATE
  SET definition = EXCLUDED.definition, sort_order = EXCLUDED.sort_order;

UPDATE app.config_schema
   SET definition = jsonb_set(
         definition,
         '{helpText}',
         to_jsonb('Zeilen-Aktionen, die Knöpfe über der Tabelle („+ Neue Zeile“, Aktionen der Leiste), die Pfeile zum Blättern, der Pfeil zum Aufklappen der Detailzeile und die Filterfelder im Tabellenkopf in Fingergröße (mindestens 44 px) und Zeilen mit mehr Luft — für Theke, Lager und Baustelle.'::text)
       )
 WHERE scope = 'element.table' AND field_key = 'options.touch';

COMMIT;
