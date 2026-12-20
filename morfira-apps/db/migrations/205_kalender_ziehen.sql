-- 205_kalender_ziehen.sql
-- Calendar: drag appointments (ADR 0305, roofer demo D24).
--
-- Until here an appointment was changed only in the form. Five properties, all in the slot “Verhalten” (Behavior):
--   - `editable`: move appointments by dragging, drag the end and, in the resource view, give them to
--     another resource. Writing goes via the record path as in the table.
--   - `targetCollection`: target for a source that is not a table of the data model (SQL) — like
--     “Schreibt in Tabelle” (writes to table) of the table (ADR 0228). Unnecessary with a `record` source.
--   - `startField`, `endField`, `resourceField` (expert): fields of the target table if the source names the
--     columns differently (`datum` instead of `termin_start`) — otherwise the column names apply.
-- Existing calendars do not change as a result (default: not draggable).

BEGIN;

INSERT INTO app.config_schema (scope, field_key, definition, sort_order) VALUES
('element.calendar', 'editable',
 '{"type":"boolean","label":"Termine ziehen","group":"Verhalten","rank":"normal","sortOrder":5030,"defaultValue":false,
   "helpText":"Termine mit der Maus (auf dem Tablet nach kurzem Halten) auf einen anderen Tag ziehen, am rechten Rand das Ende ziehen und in der Ressourcenansicht in eine andere Zeile ziehen. Gespeichert wird sofort in der Tabelle des Datenmodells – bei einer SQL-Quelle in der unter „Schreibt in Tabelle“ gewählten; die Quelle muss record_key liefern. Mit Arbeitstagen behält ein Termin seine Zahl an Arbeitstagen."}',
 5030),
('element.calendar', 'targetCollection',
 '{"type":"text","label":"Schreibt in Tabelle","group":"Verhalten","rank":"normal","sortOrder":5040,"placeholder":"auftraege",
   "dependsOn":{"field":"editable","value":true},
   "helpText":"Nur bei einer SQL-Quelle: die Tabelle des Datenmodells, in die gezogene Termine geschrieben werden. Bei einer Tabelle als Datenquelle ist es immer diese."}',
 5040),
('element.calendar', 'startField',
 '{"type":"text","label":"Feld für den Beginn","group":"Verhalten","rank":"expert","sortOrder":5050,"placeholder":"termin_start",
   "dependsOn":{"field":"editable","value":true},
   "helpText":"Feld der Zieltabelle für den Beginn, wenn die Quelle die Spalte anders nennt (etwa datum statt termin_start). Leer = Spalte für das Datum."}',
 5050),
('element.calendar', 'endField',
 '{"type":"text","label":"Feld für das Ende","group":"Verhalten","rank":"expert","sortOrder":5060,"placeholder":"termin_ende",
   "dependsOn":{"field":"editable","value":true},
   "helpText":"Feld der Zieltabelle für das Ende. Leer = Spalte für das Ende."}',
 5060),
('element.calendar', 'resourceField',
 '{"type":"text","label":"Feld für die Ressource","group":"Verhalten","rank":"expert","sortOrder":5070,"placeholder":"kolonne",
   "dependsOn":{"field":"editable","value":true},
   "helpText":"Feld der Zieltabelle für die Ressource. Leer = Spalte für die Ressource."}',
 5070)
ON CONFLICT (scope, field_key) DO UPDATE
  SET definition = EXCLUDED.definition, sort_order = EXCLUDED.sort_order;

COMMIT;
