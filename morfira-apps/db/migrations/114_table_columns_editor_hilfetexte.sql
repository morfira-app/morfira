-- 114_table_columns_editor_hilfetexte.sql
-- The column editor of the table element can now do more than its help text described.
--
-- Two statements were no longer true. First, »Spalten übernehmen« (adopt columns) only read the fields of a
-- **SQL** data source; for a table (record source) the button did not appear at all — even though
-- exactly there the data model knows the fields including their labels. Second, the field name was a
-- free-text field: the text called the column editor “structured”, yet the one entry where
-- a typo silently leaves the column empty was typed in by hand.
--
-- Pure config_schema data (descriptions), no schema change. The help generator pulls the
-- parameter tables of the builder help from exactly these rows (rule 19c) — without them
-- docs/help/element/table.md would stay at the old state.
--
-- As in mig. 113 the help file was **ahead of** the database: `docs/help/element/table.md` had long
-- mentioned freezing, collapse priority, searchable filters, cell formatting and the
-- inline-edit input types that `config_schema` did not know. The text below carries this state on
-- in full — a shorter one would have deleted the entries on the next generator run.
BEGIN;

-- ── Columns: choosing instead of typing, reading from the table as well ─────────────────────────
UPDATE app.config_schema
   SET definition = jsonb_set(definition, '{helpText}', to_jsonb(
         'Strukturierter Spalten-Editor: Feld/Titel/Breite/Ausrichtung, Fixiert (links/rechts), Einklapp-Priorität, Formatter mit Parametern, Header-Filter (text|select|number|date; select optional durchsuchbar), Footer-Aggregat (sum|avg|min|max|count), berechnete Spalten (add|subtract|multiply|divide|percent|concat), bedingte Zell-Formatierung und Inline-Edit (Eingabetyp text|number|date|select|autocomplete|checkbox|textarea). Das Feld wird aus den Feldern der Datenquelle gewählt — freie Eingabe bleibt für berechnete Spalten und SQL-Aliase möglich. »Spalten aus Tabelle lesen« (bzw. »aus Abfrage lesen«) ergänzt fehlende Spalten; bereits angelegte bleiben unverändert. Je Spalte schaltet »Editierbar« die Eingabe frei, die Vorgaben dazu stehen in der Rubrik »Bearbeiten« derselben Spalte.'::text))
 WHERE scope = 'element.table' AND field_key = 'columns';

-- ── Editing: the save action is the condition, not the checkbox ──────────────────────────────────
UPDATE app.config_schema
   SET definition = jsonb_set(definition, '{helpText}', to_jsonb(
         'Inline-Edit und »Neue Zeile« laufen über Aktionen — die Tabelle schreibt nie selbst. Ohne Speicher-Aktion bleibt eine als »Editierbar« markierte Spalte in der laufenden Seite schreibgeschützt; der Spalten-Editor weist in der Rubrik »Bearbeiten« darauf hin. Welche Spalten bearbeitbar sind und mit welchen Vorgaben (Eingabetyp, Pflichtfeld, Grenzen, Muster, Auswahlwerte), steht je Spalte im Spalten-Editor.'::text))
 WHERE scope = 'element.table' AND field_key = 'options.editing';

COMMIT;
