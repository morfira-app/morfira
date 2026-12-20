-- 241_tablet_blaettern.sql
-- “Für Tablet (große Knöpfe)” (for tablet, large buttons) also applies to paging (demo finding EL11).
--
-- After mig. 239 the buttons above the table grew along, the pagination arrows below did not:
-- on the tablet they measured 22 × 26 px, and the acceptance check reported “zu kleine Knöpfe” (buttons too small) on every counter page
-- of the village shop, although `touch` was set. Now they are at least 44 × 44 px; the text says so.

BEGIN;

UPDATE app.config_schema
   SET definition = jsonb_set(
         definition,
         '{helpText}',
         to_jsonb('Zeilen-Aktionen, die Knöpfe über der Tabelle („+ Neue Zeile“, Aktionen der Leiste) und die Pfeile zum Blättern als große Knöpfe (mindestens 44 px, wie es Finger brauchen) und Zeilen mit mehr Luft — für Theke, Lager und Baustelle.'::text)
       )
 WHERE scope = 'element.table' AND field_key = 'options.touch';

COMMIT;
