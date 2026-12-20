-- 200_knopf_groesse.sql
-- Button: size and full width (ADR 0296, roofer demo D27).
--
-- `button` knew only `variant`. On the construction-site tablet, operated with gloves, the button
-- “Kolonne: 8 Std. Arbeit buchen” (crew: book 8 h of work) was too small; the only remedy was a stylesheet of the super admin
-- (`[data-ref="btn_kolonne"] button { min-height: 64px; width: 100% }`). Now two properties in the
-- “Darstellung” (Appearance) slot, right after the style: `size` (default “Normal” = the previous size) and
-- `fullWidth`. Without a value every button stays as it was.

BEGIN;

INSERT INTO app.config_schema (scope, field_key, definition, sort_order) VALUES
('element.button', 'size',
 '{"type":"select","label":"Größe","group":"Darstellung","rank":"normal","sortOrder":3020,"defaultValue":"md",
   "options":[
     {"value":"sm","label":"Klein"},
     {"value":"md","label":"Normal"},
     {"value":"lg","label":"Groß"},
     {"value":"xl","label":"Sehr groß (Tablet, Handschuhe)"}
   ],
   "helpText":"Wie groß der Knopf ist. »Sehr groß« ist mindestens 64 Pixel hoch und für die Bedienung mit dem Finger oder mit Handschuhen gedacht, etwa auf dem Tablet an der Baustelle."}',
 3020),
('element.button', 'fullWidth',
 '{"type":"boolean","label":"Volle Breite","group":"Darstellung","rank":"normal","sortOrder":3030,"defaultValue":false,
   "helpText":"Der Knopf füllt die Breite seines Platzes im Raster. Zusammen mit »Sehr groß« entsteht eine Fläche, die sich auch im Vorbeigehen treffen lässt."}',
 3030)
ON CONFLICT (scope, field_key) DO UPDATE
  SET definition = EXCLUDED.definition, sort_order = EXCLUDED.sort_order;

COMMIT;
