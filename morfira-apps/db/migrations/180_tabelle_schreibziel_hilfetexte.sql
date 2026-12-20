-- 180_tabelle_schreibziel_hilfetexte.sql
-- ADR 0228: a table that reads via SQL writes via the standard actions into a chosen
-- table of the data model (`options.editing.targetCollection`, “Schreibt in Tabelle”, writes to table).
--
-- Purely editorial like mig. 115/116: the capability lives in the code, the field in the editor for
-- `options.editing` (type `table-editing`) — so no `config_schema` row is added. The
-- descriptions in the properties panel do come from this table, though, and there it said in
-- three places that the standard actions presuppose a table as **data source**. That was the
-- sentence an SQL table got stuck on.
--
-- Only the affected sentence is replaced (`replace`), not the whole text — the remaining sentences
-- come from mig. 116/124 and stay as they are.

BEGIN;

UPDATE app.config_schema
   SET definition = jsonb_set(definition, '{helpText}', to_jsonb(
         (definition->>'helpText') ||
         ' Liest die Tabelle per SQL, wählt »Schreibt in Tabelle«, wohin die Standard-Aktionen schreiben: gelesen wird über die Abfrage, geschrieben in diese Tabelle des Datenmodells. Die Abfrage muss dazu die Spalte record_key der Tabelle liefern (sie darf ausgeblendet sein), und bearbeitbar sind nur Spalten, die es dort gibt — Spalten aus einem Join oder berechnete Werte bleiben lesend. Steht hinter dem ersten FROM eine Tabelle des Datenmodells, schlägt der Editor sie vor.'))
 WHERE scope = 'element.table' AND field_key = 'options.editing'
   AND definition->>'helpText' NOT LIKE '%Schreibt in Tabelle%';

UPDATE app.config_schema
   SET definition = jsonb_set(definition, '{helpText}', to_jsonb(replace(
         definition->>'helpText',
         'Voraussetzung ist eine Tabelle des Datenmodells als Datenquelle.',
         'Voraussetzung ist eine Tabelle des Datenmodells als Datenquelle oder — bei einer SQL-Quelle — als Ziel unter »Bearbeitung« (»Schreibt in Tabelle«).')))
 WHERE scope = 'element.table' AND field_key = 'options.rowActions';

UPDATE app.config_schema
   SET definition = jsonb_set(definition, '{helpText}', to_jsonb(replace(
         definition->>'helpText',
         '(ohne gebaute Aktion, Tabelle des Datenmodells vorausgesetzt)',
         '(ohne gebaute Aktion; vorausgesetzt ist eine Tabelle des Datenmodells als Datenquelle oder als Ziel unter »Bearbeitung«)')))
 WHERE scope = 'element.table' AND field_key = 'options.headerActions';

COMMIT;
