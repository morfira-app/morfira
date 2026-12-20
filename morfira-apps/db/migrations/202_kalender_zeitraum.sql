-- 202_kalender_zeitraum.sql
-- Calendar: period as a continuous bar, days off (ADR 0301, roofer demo D24).
--
-- `calendar` knew only a date field. Multi-day jobs were built by the assistant in the demo via
-- `generate_series(termin_start, termin_ende, '1 day')` — one row per day, as n single chips,
-- Saturday and Sunday included. Now two properties:
--   - `endColumn` (slot “Daten” (Data), right after the date column): the end of the period; without a
--     value every appointment stays single-day as before.
--   - `workdays` (slot “Darstellung” (Appearance)): the working days; days off are skipped by a bar. Without a
--     value bars run through all days, the weekend is only marked.
-- Existing calendars do not change as a result.

BEGIN;

INSERT INTO app.config_schema (scope, field_key, definition, sort_order) VALUES
('element.calendar', 'endColumn',
 '{"type":"text","label":"Endespalte","group":"Daten","rank":"normal","sortOrder":2015,
   "placeholder":"ende",
   "helpText":"Spalte mit dem letzten Tag des Zeitraums. Dann erscheint der Termin als ein Balken von der Datumsspalte bis hierher, je Woche ein Stück. Leer = eintägiger Termin. Liegt das Ende vor dem Beginn, steht der Termin eintägig am Beginn."}',
 2015),
('element.calendar', 'workdays',
 '{"type":"multiselect","label":"Arbeitstage","group":"Darstellung","rank":"normal","sortOrder":3010,
   "options":[
     {"value":1,"label":"Mo"},
     {"value":2,"label":"Di"},
     {"value":3,"label":"Mi"},
     {"value":4,"label":"Do"},
     {"value":5,"label":"Fr"},
     {"value":6,"label":"Sa"},
     {"value":7,"label":"So"}
   ],
   "helpText":"Die Tage, an denen gearbeitet wird (1 = Montag … 7 = Sonntag). Ein mehrtägiger Termin wird über die übrigen Tage nicht weitergezogen, sondern dort unterbrochen; diese Tage sind als frei markiert. Leer = alle Tage, nur Samstag und Sonntag sind markiert."}',
 3010)
ON CONFLICT (scope, field_key) DO UPDATE
  SET definition = EXCLUDED.definition, sort_order = EXCLUDED.sort_order;

COMMIT;
