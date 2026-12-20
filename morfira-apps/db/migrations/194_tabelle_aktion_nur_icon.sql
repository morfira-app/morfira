-- 194_tabelle_aktion_nur_icon.sql
-- Table actions as a pure icon with a hint on hover (ADR 0266).
--
-- Purely editorial like mig. 180: the capability lives in the code and in the action editor (type
-- `table-actions`, fields `iconOnly` and `hint`) — no `config_schema` row is added. The
-- help texts in the properties panel do come from this table, though; without the sentence nobody looks for the
-- two new fields.
--
-- Appended instead of replaced: the other sentences come from mig. 115/116/124/180 and stay; the
-- `NOT LIKE` guard makes the run repeatable.

BEGIN;

UPDATE app.config_schema
   SET definition = jsonb_set(definition, '{helpText}', to_jsonb(
         (definition->>'helpText') ||
         ' »Nur Icon zeigen« lässt die Bezeichnung weg — sie bleibt Hinweis beim Überfahren und Name für Vorleseprogramme; ohne Icon bleibt sie sichtbar. »Hinweis beim Überfahren« ersetzt dabei die Bezeichnung (z. B. »Datensatz löschen?«) und darf ${row.feld}-Platzhalter enthalten.'))
 WHERE scope = 'element.table' AND field_key = 'options.rowActions'
   AND definition->>'helpText' NOT LIKE '%Nur Icon zeigen%';

UPDATE app.config_schema
   SET definition = jsonb_set(definition, '{helpText}', to_jsonb(
         (definition->>'helpText') ||
         ' »Nur Icon zeigen« und »Hinweis beim Überfahren« wie bei Zeilen-Aktionen.'))
 WHERE scope = 'element.table' AND field_key = 'options.headerActions'
   AND definition->>'helpText' NOT LIKE '%Nur Icon zeigen%';

COMMIT;
