-- 150_mehrfachauswahl.sql
-- A form field may take several values from a list (A8).
--
-- Occasion: assigning skills and knowledge bases to an agent was a raw JSON text field.
-- Whoever wanted to give an agent a knowledge base had to type `["wissen"]` and know the names
-- by heart; a typo was only noticed at Core's validation, forgotten square brackets
-- likewise.
--
-- The value is an **array**, not comma-separated text: the form serializes array values
-- as JSON anyway, and the target action takes them up again with `$fromJson`. The actions therefore
-- stay unchanged — it is the same path the JSON field already took.
--
-- The option sources are the same as for single selection (migrations 146/147): fixed list,
-- another element or a data source of its own.

BEGIN;

UPDATE app.config_schema
   SET definition = jsonb_set(
         definition,
         '{helpText}',
         to_jsonb('Optional. Leer lassen → Felder kommen aus dem Datenmodell der Tabelle. Sonst: [{"name":"…","label":"…","type":"text|number|boolean|date|datetime|select|multiselect|textarea|password","required":true,"options":["…"],"helpText":"Erklärung unter dem Feld"}]. type=password ⇒ write-only Secret (nie vorbefüllt). type=multiselect nimmt mehrere Werte und schickt sie als Liste. Eine Auswahl kann ihre Werte statt aus "options" auch aus Daten nehmen — entweder aus einem anderen Element der Seite: "optionsSource":{"ref":"<ref-name>","valueField":"<spalte>","labelField":"<spalte>"} (das Element muss sichtbar sein), oder aus einer eigenen Datenquelle: "optionsSource":{"source":{"type":"api","_httpConnectorName":"…","endpoint":"…","method":"GET"},"valueField":"<spalte>","labelField":"<spalte>"} — die wird serverseitig geladen und braucht kein Element auf der Seite.'::text)
       )
 WHERE scope = 'element.record-form' AND field_key = 'fields';

COMMIT;
