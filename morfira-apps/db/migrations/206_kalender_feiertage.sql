-- 206_kalender_feiertage.sql
-- Calendar: statutory holidays per federal state (ADR 0306, roofer demo D24).
--
-- Until here the calendar knew only weekdays as days off. One property in the slot “Darstellung” (Appearance):
--   - `holidayRegion`: nationwide or one state. Holidays are marked and named; with working days
--     they count as off — a bar is interrupted there, and a dragged appointment keeps its
--     number of working days across the holiday. Computed locally, no external service.
-- Existing calendars do not change as a result (default: no holidays).

BEGIN;

INSERT INTO app.config_schema (scope, field_key, definition, sort_order) VALUES
('element.calendar', 'holidayRegion',
 '{"type":"select","label":"Feiertage","group":"Darstellung","rank":"normal","sortOrder":3015,
   "options":[
     {"value":"DE","label":"Bundesweit"},
     {"value":"BW","label":"Baden-Württemberg"},
     {"value":"BY","label":"Bayern"},
     {"value":"BE","label":"Berlin"},
     {"value":"BB","label":"Brandenburg"},
     {"value":"HB","label":"Bremen"},
     {"value":"HH","label":"Hamburg"},
     {"value":"HE","label":"Hessen"},
     {"value":"MV","label":"Mecklenburg-Vorpommern"},
     {"value":"NI","label":"Niedersachsen"},
     {"value":"NW","label":"Nordrhein-Westfalen"},
     {"value":"RP","label":"Rheinland-Pfalz"},
     {"value":"SL","label":"Saarland"},
     {"value":"SN","label":"Sachsen"},
     {"value":"ST","label":"Sachsen-Anhalt"},
     {"value":"SH","label":"Schleswig-Holstein"},
     {"value":"TH","label":"Thüringen"}
   ],
   "helpText":"Gesetzliche Feiertage, die der Kalender markiert und benennt – bundesweit oder die eines Landes. Mit Arbeitstagen sind sie frei wie das Wochenende: Ein Termin wird dort unterbrochen, und beim Ziehen zählen sie nicht als Arbeitstag. Feiertage einzelner Gemeinden (etwa das Augsburger Friedensfest) fehlen; Mariä Himmelfahrt gilt für ganz Bayern. Leer = keine Feiertage."}',
 3015)
ON CONFLICT (scope, field_key) DO UPDATE
  SET definition = EXCLUDED.definition, sort_order = EXCLUDED.sort_order;

COMMIT;
