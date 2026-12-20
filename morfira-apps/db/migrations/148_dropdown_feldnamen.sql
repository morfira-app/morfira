-- 148_dropdown_feldnamen.sql
-- A select field says which column supplies the value — instead of guessing it.
--
-- Occasion: the `dropdown` mapped its options hard-wired via `value ?? id` and `label ?? name`. That
-- works as long as the source happens to be named that way. Core's setups are addressed by their **slug**
-- but also carry an `id` — so the field silently sent the wrong
-- identifier. The selection looked right, the request went nowhere ("@env/f9418a36-…" instead of
-- "@env/wissen-fragen").
--
-- The field names are the same as for `optionsSource` of the table and of the form (ADR 0072).
-- A third vocabulary for the same thing would have been the mistake.
--
-- Classification per rule 15l: slot “Daten” (data), after `staticData`.

BEGIN;

INSERT INTO app.config_schema (scope, field_key, definition, sort_order) VALUES
('element.dropdown', 'valueField',
 '{"type":"text","label":"Feld mit dem Wert","group":"Daten","rank":"normal","sortOrder":2040,"helpText":"Spalte der Datenquelle, die den Wert liefert, der beim Absenden reist (z. B. slug). Ohne Angabe wird geraten: value, sonst id — was zur falschen Kennung führt, wenn die Gegenstelle etwas anderes erwartet."}', 2040),
('element.dropdown', 'labelField',
 '{"type":"text","label":"Feld mit der Beschriftung","group":"Daten","rank":"normal","sortOrder":2050,"helpText":"Spalte, die im Feld erscheint (z. B. name). Ohne Angabe: label, name, value, id — in dieser Reihenfolge."}', 2050)
ON CONFLICT (scope, field_key) DO UPDATE SET definition = EXCLUDED.definition, sort_order = EXCLUDED.sort_order;

COMMIT;
