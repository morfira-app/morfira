-- 339_anlegen_gelingt_hilfetexte.sql
-- Help texts for ADR 0641: a window or a form that creates records completes itself from the data model,
-- and a relation can be edited as a choice of the target table's records. The old texts said that
-- relations cannot be edited and described the field list as if every entry had to be spelled out.
-- Only the affected wording is replaced; saved pages do not change.

UPDATE app.config_schema
   SET definition = jsonb_set(definition, '{helpText}', to_jsonb(
         replace(replace(definition->>'helpText',
           'select|autocomplete|checkbox|textarea)',
           'select|autocomplete|reference|checkbox|textarea; reference bietet die Datensätze der Zieltabelle einer Beziehung zur Wahl und speichert ihren Schlüssel)'),
           'Beziehungen bleiben ohne Bearbeiten',
           'Beziehungen werden als Auswahl der Datensätze bearbeitet')))
 WHERE scope = 'element.table' AND field_key = 'columns';

UPDATE app.config_schema
   SET definition = jsonb_set(definition, '{helpText}', to_jsonb(
         replace(definition->>'helpText',
           'diese schreibt dann auch selbst, hier wird keine Aktion gebraucht.',
           'diese schreibt dann auch selbst, hier wird keine Aktion gebraucht. Mit »Datensatz anlegen« fragt das Fenster nach jedem Pflichtfeld des Datenmodells von selbst, auch ohne Spalte dafür; fehlt der Entwurfszeile eine Zelle für ein Pflichtfeld, öffnet die laufende Tabelle stattdessen das Fenster.')))
 WHERE scope = 'element.table' AND field_key = 'options.editing';

UPDATE app.config_schema
   SET definition = jsonb_set(definition, '{helpText}', to_jsonb(
         replace(definition->>'helpText',
           'Felder kommen aus dem Datenmodell der Tabelle. Sonst: [{',
           'Felder kommen aus dem Datenmodell der Tabelle. Sonst genügen Namen, z. B. ["kunde","datum"]: Typ, Beschriftung, Auswahlwerte und das Ziel einer Beziehung ergänzt das Datenmodell, und beim Anlegen kommen ausgelassene Pflichtfelder am Ende dazu. Ein Eintrag nennt nur, was abweichen soll: [{')))
 WHERE scope = 'element.record-form' AND field_key = 'fields';
