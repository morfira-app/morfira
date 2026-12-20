-- 146_auswahl_aus_lebenden_daten.sql
-- A select field of a form may fetch its values from another element (A7).
--
-- Occasion: in every administration form there was a free-text field with a hint instead of a selection
-- — “Name aus der Modell-Liste” (name from the model list), “Schlüssel aus der Rezept-Tabelle darüber” (key from the recipe table above). The user had to
-- know the value and type it in without errors; a typo was only noticed at the remote system. It was
-- also the point at which the Core Console was still inferior to the old Core frontend.
--
-- The design is **not new**: the table has used `optionsSource` for inline editing and
-- column filters since ADR 0072. A second vocabulary for the same thing would have been the mistake.
--
-- The fields of a form are maintained as JSON — the help text IS the handling here
-- (rule 30c). If the possibility is not stated in it, it does not exist for the builder.

BEGIN;

UPDATE app.config_schema
   SET definition = jsonb_set(
         definition,
         '{helpText}',
         to_jsonb('Optional. Leer lassen → Felder kommen aus dem Datenmodell der Tabelle. Sonst: [{"name":"…","label":"…","type":"text|number|boolean|date|datetime|select|textarea|password","required":true,"options":["…"],"helpText":"Erklärung unter dem Feld"}]. type=password ⇒ write-only Secret (nie vorbefüllt). Eine Auswahl kann ihre Werte statt aus "options" auch aus einem anderen Element der Seite nehmen: "optionsSource":{"ref":"<ref-name>","valueField":"<spalte>","labelField":"<spalte>"} — gelesen werden dessen Zeilen, die Liste folgt seinen Aktualisierungen.'::text)
       )
 WHERE scope = 'element.record-form' AND field_key = 'fields';

COMMIT;
