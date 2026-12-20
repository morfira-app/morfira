-- 207_kalender_laden_nach_zeitraum.sql
-- Calendar: load only the visible period (ADR 0307, roofer demo D24).
--
-- Until here a calendar fetched all rows of its source; a `record` source silently caps at 1000
-- (ADR 0078), sorted by last change. One property in the slot “Daten” (Data):
--   - `loadVisibleRange`: the server returns only appointments that reach into the visible period (with
--     one week of buffer); the calendar loads more when paging. With a table as source and with
--     SQL on the own database; via an external connection it keeps loading everything.
-- Existing calendars do not change as a result (default: off).

BEGIN;

INSERT INTO app.config_schema (scope, field_key, definition, sort_order) VALUES
('element.calendar', 'loadVisibleRange',
 '{"type":"boolean","label":"Nur sichtbaren Zeitraum laden","group":"Daten","rank":"normal","sortOrder":2040,"defaultValue":false,
   "helpText":"Lädt nur die Termine, die in den angezeigten Monat oder die angezeigte Woche reichen, und beim Blättern die nächsten nach. Für Pläne mit vielen Terminen: Ohne diese Einstellung holt der Kalender alle Zeilen der Quelle, von einer Tabelle höchstens 1000. Geht bei einer Tabelle als Quelle und bei SQL auf der eigenen Datenbank, nicht über eine externe Verbindung. Andere Elemente lesen den Zeitraum als ${page.elements.<kalender>.from} und .to."}',
 2040)
ON CONFLICT (scope, field_key) DO UPDATE
  SET definition = EXCLUDED.definition, sort_order = EXCLUDED.sort_order;

COMMIT;
