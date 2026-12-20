-- 242_tablet_aufklappen.sql
-- “Für Tablet (große Knöpfe)” (for tablet, large buttons) also applies to the arrow of the detail row (demo finding EL14).
--
-- With `options.responsive` narrow tables fold columns into a detail row. Its arrow measured on the
-- tablet 13 × 20 px, although `touch` was set; the acceptance check of the electrician start page reported “zu kleine
-- Knöpfe” (buttons too small). Now it is at least 44 × 44 px; the text says so.

BEGIN;

UPDATE app.config_schema
   SET definition = jsonb_set(
         definition,
         '{helpText}',
         to_jsonb('Zeilen-Aktionen, die Knöpfe über der Tabelle („+ Neue Zeile“, Aktionen der Leiste), die Pfeile zum Blättern und der Pfeil zum Aufklappen der Detailzeile als große Knöpfe (mindestens 44 px, wie es Finger brauchen) und Zeilen mit mehr Luft — für Theke, Lager und Baustelle.'::text)
       )
 WHERE scope = 'element.table' AND field_key = 'options.touch';

COMMIT;
