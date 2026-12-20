-- Migration 088: free input filter elements (E3) — 'input' (text), 'number-input' (number),
-- 'toggle' (switch). Closes the palette gap “only dropdown/datepicker/multiselect as
-- filters”. Schema-driven elements (rule 15 / ADR 0002): the
-- config fields live as config_schema rows; the editor generates the form from them, no
-- schema change. Each element publishes its value under the reference name — data sources
-- consume it as ${page.elements.<ref>.value} and reload via the dependency graph.
BEGIN;

INSERT INTO app.config_schema (scope, field_key, definition, sort_order) VALUES
-- input (text field)
('element.input', 'label',       '{"type":"token","label":"Bezeichnung","group":"Allgemein","localizable":true}', 10),
('element.input', 'defaultValue','{"type":"text","label":"Standardwert","group":"Allgemein","helpText":"Token erlaubt (z. B. ${params.q})."}', 20),
('element.input', 'placeholder', '{"type":"text","label":"Platzhalter","group":"Darstellung"}', 30),
('element.input', 'required',    '{"type":"boolean","label":"Pflichtfeld","group":"Verhalten","defaultValue":false}', 40),
('element.input', 'autoApply',   '{"type":"boolean","label":"Automatisch anwenden","group":"Verhalten","defaultValue":true}', 50),
('element.input', 'debounceMs',  '{"type":"number","label":"Verzögerung (ms)","group":"Verhalten","defaultValue":400,"advanced":true,"helpText":"Wartezeit nach der letzten Eingabe, bevor abhängige Elemente neu laden."}', 60),
('element.input', 'helpText',    '{"type":"text","label":"Hilfetext","group":"Darstellung","advanced":true}', 70),
-- number-input (number field)
('element.number-input', 'label',       '{"type":"token","label":"Bezeichnung","group":"Allgemein","localizable":true}', 10),
('element.number-input', 'defaultValue','{"type":"text","label":"Standardwert","group":"Allgemein"}', 20),
('element.number-input', 'placeholder', '{"type":"text","label":"Platzhalter","group":"Darstellung"}', 30),
('element.number-input', 'min',         '{"type":"number","label":"Minimum","group":"Wertebereich"}', 40),
('element.number-input', 'max',         '{"type":"number","label":"Maximum","group":"Wertebereich"}', 50),
('element.number-input', 'step',        '{"type":"number","label":"Schrittweite","group":"Wertebereich"}', 60),
('element.number-input', 'required',    '{"type":"boolean","label":"Pflichtfeld","group":"Verhalten","defaultValue":false}', 70),
('element.number-input', 'autoApply',   '{"type":"boolean","label":"Automatisch anwenden","group":"Verhalten","defaultValue":true}', 80),
('element.number-input', 'debounceMs',  '{"type":"number","label":"Verzögerung (ms)","group":"Verhalten","defaultValue":400,"advanced":true}', 90),
('element.number-input', 'helpText',    '{"type":"text","label":"Hilfetext","group":"Darstellung","advanced":true}', 100),
-- toggle (switch)
('element.toggle', 'label',    '{"type":"token","label":"Bezeichnung","group":"Allgemein","localizable":true}', 10),
('element.toggle', 'defaultOn','{"type":"boolean","label":"Standardmäßig an","group":"Allgemein","defaultValue":false}', 20),
('element.toggle', 'onValue',  '{"type":"text","label":"Wert (an)","group":"Werte","defaultValue":"true","helpText":"Publizierter Wert, wenn eingeschaltet."}', 30),
('element.toggle', 'offValue', '{"type":"text","label":"Wert (aus)","group":"Werte","defaultValue":"","helpText":"Publizierter Wert, wenn ausgeschaltet — leer = kein Filter."}', 40),
('element.toggle', 'autoApply','{"type":"boolean","label":"Automatisch anwenden","group":"Verhalten","defaultValue":true}', 50),
('element.toggle', 'helpText', '{"type":"text","label":"Hilfetext","group":"Darstellung","advanced":true}', 60)
ON CONFLICT (scope, field_key) DO UPDATE SET definition = EXCLUDED.definition, sort_order = EXCLUDED.sort_order;

COMMIT;
