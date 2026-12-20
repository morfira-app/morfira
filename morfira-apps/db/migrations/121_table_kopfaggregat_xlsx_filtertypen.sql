-- 121_table_kopfaggregat_xlsx_filtertypen.sql
-- Three small additions to the table element (E3, E4, E5 of the table analysis):
--
--   E3  Header aggregate per column (column editor) — the same calculation as in the footer, only on top.
--   E4  XLSX export as a button above the table (generated server-side with ExcelJS).
--   E5  Filter types multi-select, yes/no, timestamp and time-of-day range.
--
-- E3 and E5 live in the column configuration and therefore only need an updated
-- help text; E4 is a separate switch next to CSV and JSON.

BEGIN;

INSERT INTO app.config_schema (scope, field_key, definition, sort_order) VALUES
('element.table', 'options.exportXlsx',
 '{"type":"boolean","label":"XLSX-Export","group":"Verhalten","advanced":true,"defaultValue":false,
   "helpText":"Erzeugt ein Tabellenblatt aus den **angezeigten** Zeilen und Spalten — also gefiltert, sortiert und in der gewählten Spaltenauswahl. Anders als CSV und JSON entsteht die Datei auf dem Server; sehr große Listen (über 20.000 Zeilen) lehnt der Export ab."}',
 155)
ON CONFLICT (scope, field_key) DO UPDATE SET definition = EXCLUDED.definition;

UPDATE app.config_schema
   SET definition = jsonb_set(definition, '{helpText}', to_jsonb(
         'Strukturierter Spalten-Editor: Feld/Titel/Breite/Ausrichtung, Fixiert (links/rechts), Einklapp-Priorität, Formatter mit Parametern, Header-Filter (text|select|multiselect|boolean|number|date|datetime|time; die Auswahl-Filter optional durchsuchbar), Aggregat im Fuß **und im Kopf** (sum|avg|min|max|count), berechnete Spalten (add|subtract|multiply|divide|percent|concat — oder eine gespeicherte Rechenvorschrift, die beim Laden in der Sandbox läuft), bedingte Zell-Formatierung und Inline-Edit (Eingabetyp text|number|date|select|autocomplete|checkbox|textarea). Das Feld wird aus den Feldern der Datenquelle gewählt — freie Eingabe bleibt für berechnete Spalten und SQL-Aliase möglich. »Spalten aus Tabelle lesen« (bzw. »aus Abfrage lesen«) ergänzt fehlende Spalten; bereits angelegte bleiben unverändert. Ein Auswahl-Filter nimmt seine Werte statisch, aus einem anderen Seiten-Element (Quell-Element/Wert-Feld/Anzeige-Feld) oder, wenn beides fehlt, aus den geladenen Daten. Je Spalte schaltet »Editierbar« die Eingabe frei, die Vorgaben dazu stehen in der Rubrik »Bearbeiten« derselben Spalte — dort auch, **wann** die Spalte Eingabe zulässt (beim Anlegen und Ändern, nur beim Anlegen, nur beim Ändern), ihre Vorbelegung beim Anlegen (${…}-Tokens erlaubt) und ihr Platzhalter.'::text))
 WHERE scope = 'element.table' AND field_key = 'columns';

COMMIT;
