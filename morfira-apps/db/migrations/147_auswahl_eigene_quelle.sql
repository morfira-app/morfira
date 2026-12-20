-- 147_auswahl_eigene_quelle.sql
-- A select field may name its own data source — not just another element.
--
-- Migration 146 brought `optionsSource.ref`: the values come from the rows of another
-- element on the page. For administration forms this does not suffice — the source element must be **rendered**
-- in order to publish its rows. There is no invisible data element, a dialog
-- renders its children only when open, and a `dropdown` publishes its value, not its
-- rows. The model list would thus have had to sit on the agents page just so that a field
-- can read it.
--
-- `optionsSource.source` instead takes a data source in the same form that every element
-- knows. Loading happens server-side (`…/elements/:id/field-options`); the source **never** travels over
-- the wire, the server reads it from the stored configuration — a route that accepted an
-- arbitrary data source from the client would be an open door with the rights of the server.
--
-- The help text IS the handling here (rule 30c): the fields are maintained as JSON.

BEGIN;

UPDATE app.config_schema
   SET definition = jsonb_set(
         definition,
         '{helpText}',
         to_jsonb('Optional. Leer lassen → Felder kommen aus dem Datenmodell der Tabelle. Sonst: [{"name":"…","label":"…","type":"text|number|boolean|date|datetime|select|textarea|password","required":true,"options":["…"],"helpText":"Erklärung unter dem Feld"}]. type=password ⇒ write-only Secret (nie vorbefüllt). Eine Auswahl kann ihre Werte statt aus "options" auch aus Daten nehmen — entweder aus einem anderen Element der Seite: "optionsSource":{"ref":"<ref-name>","valueField":"<spalte>","labelField":"<spalte>"} (das Element muss sichtbar sein), oder aus einer eigenen Datenquelle: "optionsSource":{"source":{"type":"api","_httpConnectorName":"…","endpoint":"…","method":"GET"},"valueField":"<spalte>","labelField":"<spalte>"} — die wird serverseitig geladen und braucht kein Element auf der Seite.'::text)
       )
 WHERE scope = 'element.record-form' AND field_key = 'fields';

COMMIT;
