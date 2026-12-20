-- 239_tablet_knoepfe_ueber_der_tabelle.sql
-- “Für Tablet (große Knöpfe)” (for tablet, large buttons) also applies to the buttons above the table (addendum to ADR 0397).
--
-- Until here `options.touch` enlarged only the row actions. “+ Neue Zeile” (+ new row) measured on the tablet
-- 86 × 26 px (look in the third demo run), although the assistant had set `touch` — the
-- label of the option promised more than it kept. Now “+ Neue Zeile”, the
-- control of the draft row and the actions of the bar grow too; the text says so.

BEGIN;

UPDATE app.config_schema
   SET definition = jsonb_set(
         definition,
         '{helpText}',
         to_jsonb('Zeilen-Aktionen und die Knöpfe über der Tabelle („+ Neue Zeile“, Aktionen der Leiste) als große Knöpfe (mindestens 44 px hoch, wie es Finger brauchen) und Zeilen mit mehr Luft — für Theke, Lager und Baustelle.'::text)
       )
 WHERE scope = 'element.table' AND field_key = 'options.touch';

COMMIT;
