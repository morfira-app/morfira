-- 184_fremde_tabellen_hilfetexte.sql
-- ADR 0236: source, form and write target may name a table of **another** app —
-- qualified `app_schema.table`, with a grant under Zugriff → Datenzugriff (Access → Data access) (“lesen” (read) for
-- source and form display, “schreiben” (write) for saving and deleting).
--
-- Purely editorial like mig. 180: the capability lives in the code. The description in the properties
-- panel does come from this table, though, and there it so far said only “Name der Tabelle im
-- App-Record-Store” (name of the table in the app record store) — that a foreign table goes with its schema in front was nowhere.
-- One sentence is added; the rest of the text stays. The data source (type “Tabelle”) is described by
-- the editor itself (translation).

BEGIN;

UPDATE app.config_schema
   SET definition = jsonb_set(definition, '{helpText}', to_jsonb(
         (definition->>'helpText') ||
         ' Eine Tabelle einer anderen App steht mit deren Schema davor (z. B. stammdaten.kunden) und braucht eine Freigabe unter Zugriff → Datenzugriff: »lesen« zum Anzeigen, »schreiben« zum Speichern und Löschen.'))
 WHERE scope = 'element.record-form' AND field_key = 'collection'
   AND definition->>'helpText' NOT LIKE '%Datenzugriff%';

COMMIT;
