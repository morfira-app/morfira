-- 163_tabelle_bearbeiten_ableiten.sql
-- “Spalten lesen” (read columns) derives editing and completes existing columns (ADR 0200).
--
-- Only the help text of the columns field changes: it names the new input type `datetime` and says
-- what “Spalten aus Tabelle lesen” (read columns from table) now brings along. The derivation itself
-- is code (`column-derive.ts`, `mergeDataSourceColumns`) and needs no data migration; live, no
-- table carries the old, ineffective form `edit.type` (counted on 2026-10-02).

BEGIN;

INSERT INTO app.config_schema (scope, field_key, definition, sort_order) VALUES
('element.table', 'columns',
 '{"rank":"primary","type":"table-columns","group":"Daten","label":"Spalten","helpText":"Strukturierter Spalten-Editor: Feld/Titel/Breite/Ausrichtung, Fixiert (links/rechts), Einklapp-Priorität, Formatter mit Parametern, Header-Filter (text|select|multiselect|boolean|number|date|datetime|time; die Auswahl-Filter optional durchsuchbar), Aggregat im Fuß **und im Kopf** (sum|avg|min|max|count), berechnete Spalten (add|subtract|multiply|divide|percent|concat — oder eine gespeicherte Rechenvorschrift, die beim Laden in der Sandbox läuft), bedingte Zell-Formatierung und Inline-Edit (Eingabetyp text|number|date|datetime|select|autocomplete|checkbox|textarea). Das Feld wird aus den Feldern der Datenquelle gewählt — freie Eingabe bleibt für berechnete Spalten und SQL-Aliase möglich. »Spalten aus Tabelle lesen« (bzw. »aus Abfrage lesen«) ergänzt fehlende Spalten — bei einer Tabelle des Datenmodells samt Filter, Format und **Bearbeiten** (Eingabetyp, Pflichtfeld, Schlüssel nur beim Anlegen, Auswahlwerte, Vorbelegung) — und ergänzt bei vorhandenen Spalten fehlende Bearbeiten-Vorgaben. Gesetztes bleibt unverändert, eine abgeschaltete Spalte bleibt aus; Beziehungen bleiben ohne Bearbeiten. Ein Auswahl-Filter nimmt seine Werte statisch, aus einem anderen Seiten-Element (Quell-Element/Wert-Feld/Anzeige-Feld) oder, wenn beides fehlt, aus den geladenen Daten. Je Spalte schaltet »Editierbar« die Eingabe frei, die Vorgaben dazu stehen in der Rubrik »Bearbeiten« derselben Spalte — dort auch, **wann** die Spalte Eingabe zulässt (beim Anlegen und Ändern, nur beim Anlegen, nur beim Ändern), ihre Vorbelegung beim Anlegen (${…}-Tokens erlaubt) und ihr Platzhalter.","sortOrder":2010}', 2010)
ON CONFLICT (scope, field_key) DO UPDATE
  SET definition = EXCLUDED.definition, sort_order = EXCLUDED.sort_order;

COMMIT;
