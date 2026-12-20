-- 118_table_funktions_spalten.sql
-- ADR 0073: a computed column may name a **stored** computation rule
-- (`computed: { op: "function", fn: "<name>" }`) — the same artifacts that the `js_transform` step
-- uses (ADR 0068), computed on load in the QuickJS sandbox.
--
-- Purely editorial: the capability lives in the code, here it is named in the properties panel.
-- A capability that the panel conceals is not used (rule 19c).

UPDATE app.config_schema
   SET definition = jsonb_set(definition, '{helpText}', to_jsonb(
         'Strukturierter Spalten-Editor: Feld/Titel/Breite/Ausrichtung, Fixiert (links/rechts), Einklapp-Priorität, Formatter mit Parametern, Header-Filter (text|select|number|date; select optional durchsuchbar), Footer-Aggregat (sum|avg|min|max|count), berechnete Spalten (add|subtract|multiply|divide|percent|concat — oder eine gespeicherte Rechenvorschrift, die beim Laden in der Sandbox läuft), bedingte Zell-Formatierung und Inline-Edit (Eingabetyp text|number|date|select|autocomplete|checkbox|textarea). Das Feld wird aus den Feldern der Datenquelle gewählt — freie Eingabe bleibt für berechnete Spalten und SQL-Aliase möglich. »Spalten aus Tabelle lesen« (bzw. »aus Abfrage lesen«) ergänzt fehlende Spalten; bereits angelegte bleiben unverändert. Ein select-Filter nimmt seine Auswahlwerte statisch, aus einem anderen Seiten-Element (Quell-Element/Wert-Feld/Anzeige-Feld — wie bei den Auswahlwerten eines Eingabefelds) oder, wenn beides fehlt, aus den geladenen Daten. Je Spalte schaltet »Editierbar« die Eingabe frei, die Vorgaben dazu stehen in der Rubrik »Bearbeiten« derselben Spalte — dort auch, **wann** die Spalte Eingabe zulässt (beim Anlegen und Ändern, nur beim Anlegen, nur beim Ändern), ihre Vorbelegung beim Anlegen (${…}-Tokens erlaubt) und ihr Platzhalter.'::text))
 WHERE scope = 'element.table' AND field_key = 'columns';
