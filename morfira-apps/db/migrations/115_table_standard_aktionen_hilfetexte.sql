-- 115_table_standard_aktionen_hilfetexte.sql
-- ADR 0070: every “Aktion wählen” (choose action) field of the table element will from now on list the
-- **standard actions** first — ready-made write operations on the app record store that nobody has to
-- create. The capability lives in the code; the descriptions in the properties panel come from this
-- table, and the help generator pulls them from here (rule 19c).
--
-- Like mig. 113: purely editorial, functionally this changes nothing. But a panel that
-- conceals a capability is the reason nobody uses it — and here it is the one that spares the detour via
-- the action builder.

UPDATE app.config_schema
   SET definition = jsonb_set(definition, '{helpText}', to_jsonb(
         'Buttons je Zeile. Bei »Aktion ausführen« stehen oben die Standard-Aktionen (Datensatz löschen/duplizieren) — sie brauchen keine gebaute Aktion und bringen Beschriftung, Symbol, Stil und Rückfrage mit; Voraussetzung ist eine Tabelle des Datenmodells als Datenquelle. URL/Parameter dürfen ${row.feld}-Platzhalter enthalten. Bei einer eigenen Aktion schreibt »Ergebnis → Elemente« Ergebnis-Variablen des Laufs in Seiten-Elemente zurück (abhängige Datenquellen laden neu).'::text))
 WHERE scope = 'element.table' AND field_key = 'options.rowActions';

UPDATE app.config_schema
   SET definition = jsonb_set(definition, '{helpText}', to_jsonb(
         'Buttons in der Toolbar. Bei »Aktion ausführen« steht oben die Standard-Aktion »Ausgewählte löschen« (ohne gebaute Aktion, Tabelle des Datenmodells vorausgesetzt). »Auf Auswahl anwenden« verarbeitet die markierten Zeilen (Mehrfach-Auswahl nötig). »Ergebnis → Elemente« wie bei Zeilen-Aktionen.'::text))
 WHERE scope = 'element.table' AND field_key = 'options.headerActions';

UPDATE app.config_schema
   SET definition = jsonb_set(definition, '{helpText}', to_jsonb(
         'Inline-Edit und »Neue Zeile« laufen über Aktionen — die Tabelle schreibt nie selbst. Für den Normalfall genügen die Standard-Aktionen »Änderung speichern« bzw. »Datensatz anlegen«: Sie schreiben direkt in die Tabelle des Datenmodells, ohne dass eine Aktion gebaut werden muss. Eine eigene Aktion braucht erst, wer mehr tun will als das Feld zu schreiben. Ohne gewähltes Speicher-Ziel bleibt eine als »Editierbar« markierte Spalte in der laufenden Seite schreibgeschützt; der Spalten-Editor weist in der Rubrik »Bearbeiten« darauf hin. Welche Spalten bearbeitbar sind und mit welchen Vorgaben (Eingabetyp, Pflichtfeld, Grenzen, Muster, Auswahlwerte), steht je Spalte im Spalten-Editor.'::text))
 WHERE scope = 'element.table' AND field_key = 'options.editing';
