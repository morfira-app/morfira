-- 116_table_erfassungswege_hilfetexte.sql
-- ADR 0071: “Neue Zeile” (new row) now knows three ways of data entry (window, draft row in the table,
-- own page), and the column category “Bearbeiten” (editing) separates creating from changing (`scope`) with
-- prefill and placeholder.
--
-- Like mig. 113/115: purely editorial. The descriptions in the properties panel come from this
-- table, and the help generator pulls them from here (rule 19c) — a capability that the panel
-- conceals is not used.

UPDATE app.config_schema
   SET definition = jsonb_set(definition, '{helpText}', to_jsonb(
         'Inline-Edit und »Neue Zeile« laufen über Aktionen — die Tabelle schreibt nie selbst. Für den Normalfall genügen die Standard-Aktionen »Änderung speichern« bzw. »Datensatz anlegen«: Sie schreiben direkt in die Tabelle des Datenmodells, ohne dass eine Aktion gebaut werden muss. Wie eine neue Zeile **erfasst** wird, wählt »Erfassung«: als Fenster (Vorgabe), direkt in der Tabelle als Entwurfszeile (Enter übernimmt, Esc verwirft) oder auf einer eigenen Seite, die Sie selbst bauen — diese schreibt dann auch selbst, hier wird keine Aktion gebraucht. Ohne gewähltes Speicher-Ziel bleibt eine als »Editierbar« markierte Spalte in der laufenden Seite schreibgeschützt; der Spalten-Editor weist in der Rubrik »Bearbeiten« darauf hin. Welche Spalten bearbeitbar sind und mit welchen Vorgaben (Eingabetyp, Pflichtfeld, Grenzen, Muster, Auswahlwerte, Vorbelegung, Anlegen/Ändern), steht je Spalte im Spalten-Editor.'::text))
 WHERE scope = 'element.table' AND field_key = 'options.editing';

UPDATE app.config_schema
   SET definition = jsonb_set(definition, '{helpText}', to_jsonb(
         'Strukturierter Spalten-Editor: Feld/Titel/Breite/Ausrichtung, Fixiert (links/rechts), Einklapp-Priorität, Formatter mit Parametern, Header-Filter (text|select|number|date; select optional durchsuchbar), Footer-Aggregat (sum|avg|min|max|count), berechnete Spalten (add|subtract|multiply|divide|percent|concat), bedingte Zell-Formatierung und Inline-Edit (Eingabetyp text|number|date|select|autocomplete|checkbox|textarea). Das Feld wird aus den Feldern der Datenquelle gewählt — freie Eingabe bleibt für berechnete Spalten und SQL-Aliase möglich. »Spalten aus Tabelle lesen« (bzw. »aus Abfrage lesen«) ergänzt fehlende Spalten; bereits angelegte bleiben unverändert. Je Spalte schaltet »Editierbar« die Eingabe frei, die Vorgaben dazu stehen in der Rubrik »Bearbeiten« derselben Spalte — dort auch, **wann** die Spalte Eingabe zulässt (beim Anlegen und Ändern, nur beim Anlegen, nur beim Ändern), ihre Vorbelegung beim Anlegen (${…}-Tokens erlaubt) und ihr Platzhalter.'::text))
 WHERE scope = 'element.table' AND field_key = 'columns';
