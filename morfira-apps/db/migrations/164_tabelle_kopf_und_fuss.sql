-- 164_tabelle_kopf_und_fuss.sql
-- Bar actions in the header or footer, export at the bottom right (ADR 0201).
--
-- The field key `options.headerActions` stays (existing data); the label becomes
-- “Kopf- und Fuß-Aktionen” (header and footer actions), and the help text explains the position of
-- each action. CSV and JSON get a help text that says where their button is.

BEGIN;

INSERT INTO app.config_schema (scope, field_key, definition, sort_order) VALUES
('element.table', 'options.headerActions',
 '{"rank":"normal","type":"table-actions","group":"Verhalten","label":"Kopf- und Fuß-Aktionen","helpText":"Knöpfe über oder unter der Tabelle. Je Aktion wählt »Lage«, wo sie steht: im Kopf oder im Fuß, links- oder rechtsbündig (ohne Angabe: Kopf, rechts). Im Fuß teilen sich die Knöpfe die Zeile mit der Paginierung; ohne Paginierung erscheint die Fuß-Leiste, sobald dort etwas steht. Bei »Aktion ausführen« steht oben die Standard-Aktion »Ausgewählte löschen« (ohne gebaute Aktion, Tabelle des Datenmodells vorausgesetzt). »Auf Auswahl anwenden« verarbeitet die markierten Zeilen (Mehrfach-Auswahl nötig). »Ergebnis → Elemente« wie bei Zeilen-Aktionen. Bedingungen (»Nur zeigen, wenn« / »Nur benutzbar, wenn«) gelten hier für **jede** markierte Zeile; ohne Auswahl bleiben sie unausgewertet.","sortOrder":5030}', 5030),
('element.table', 'options.exportCsv',
 '{"rank":"expert","type":"boolean","group":"Ausgabe","label":"Als CSV","sortOrder":6010,"defaultValue":false,"helpText":"Der Knopf steht unten rechts unter der Tabelle, zusammen mit den übrigen Export-Knöpfen. Exportiert werden die angezeigten Spalten."}', 6010),
('element.table', 'options.exportJson',
 '{"rank":"expert","type":"boolean","group":"Ausgabe","label":"Als JSON","sortOrder":6020,"defaultValue":false,"helpText":"Der Knopf steht unten rechts unter der Tabelle. Je Zeile ein Objekt mit den angezeigten Spalten."}', 6020)
ON CONFLICT (scope, field_key) DO UPDATE
  SET definition = EXCLUDED.definition, sort_order = EXCLUDED.sort_order;

COMMIT;
