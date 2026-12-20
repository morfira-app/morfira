-- 278_formate_aus_dem_datenmodell.sql
-- Format from the data model (ADR 0477).
--
-- The table's column editor has a button »Formate aus dem Datenmodell übernehmen« (apply formats from
-- the data model), and the format `number` knows the unit per row (`suffixField`, spike G9). Both are
-- in the help text of the field `columns`. Text only — saved tables do not change.

BEGIN;

UPDATE app.config_schema
   SET definition = definition
         || jsonb_build_object(
              'helpText', 'Strukturierter Spalten-Editor: Feld/Titel/Breite/Ausrichtung, Fixiert (links/rechts), Einklapp-Priorität, Formatter mit Parametern, Header-Filter (text|select|multiselect|boolean|number|date|datetime|time; die Auswahl-Filter optional durchsuchbar), Aggregat im Fuß **und im Kopf** (sum|avg|min|max|count), berechnete Spalten (add|subtract|multiply|divide|percent|concat — oder eine gespeicherte Rechenvorschrift, die beim Laden in der Sandbox läuft), bedingte Zell-Formatierung und Inline-Edit (Eingabetyp text|number|date|datetime|select|autocomplete|checkbox|textarea). Das Feld wird aus den Feldern der Datenquelle gewählt — freie Eingabe bleibt für berechnete Spalten und SQL-Aliase möglich. »Spalten aus Tabelle lesen« (bzw. »aus Abfrage lesen«) ergänzt fehlende Spalten — bei einer Tabelle des Datenmodells samt Filter, Format und **Bearbeiten** (Eingabetyp, Pflichtfeld, Schlüssel nur beim Anlegen, Auswahlwerte, Vorbelegung) — und ergänzt bei vorhandenen Spalten fehlende Bearbeiten-Vorgaben. Gesetztes bleibt unverändert, eine abgeschaltete Spalte bleibt aus; Beziehungen bleiben ohne Bearbeiten. Ein Auswahl-Filter nimmt seine Werte statisch, aus einem anderen Seiten-Element (Quell-Element/Wert-Feld/Anzeige-Feld) oder, wenn beides fehlt, aus den geladenen Daten. Je Spalte schaltet »Editierbar« die Eingabe frei, die Vorgaben dazu stehen in der Rubrik »Bearbeiten« derselben Spalte — dort auch, **wann** die Spalte Eingabe zulässt (beim Anlegen und Ändern, nur beim Anlegen, nur beim Ändern), ihre Vorbelegung beim Anlegen (${…}-Tokens erlaubt) und ihr Platzhalter. »Formate aus dem Datenmodell übernehmen« zeigt bei einer Tabelle des Datenmodells, welche Spalten ohne Format das Format ihres Feldes bekämen (Auswahl → Plakette, Geldbetrag und Prozent aus der Einheit oder Beschriftung, Zahl, Datum, Ja/Nein), nennt Auswahlwerte, die wie Kennungen aussehen und keine Beschriftung haben, und übernimmt erst auf Klick — ein gesetztes Format bleibt. Beim Format »number« setzt »Einheit aus Spalte« (`suffixField`) die Einheit je Zeile: „250 m“ neben „120 Stk“.'
            )
 WHERE scope = 'element.table' AND field_key = 'columns';

COMMIT;
