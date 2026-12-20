-- Migration 090: 'dialog' element (E2) — modal/drawer container with embedded child elements.
-- Closes the palette gap “no full-fledged dialog/drawer”: so far
-- only the UI rule action open_modal could show static text. Schema-driven element
-- (rule 15 / ADR 0002). Opening/closing runs over the existing event bus: a button/row action
-- fires the configured openEvent/closeEvent via emit_event — no new action type, no engine
-- change. Children as an element ID array in config.children (as with the container).
BEGIN;

INSERT INTO app.config_schema (scope, field_key, definition, sort_order) VALUES
('element.dialog', 'title',      '{"type":"token","label":"Titel","group":"Allgemein","localizable":true}', 10),
('element.dialog', 'variant',    '{"type":"select","label":"Darstellung","group":"Allgemein","defaultValue":"modal","options":[{"value":"modal","label":"Modal (zentriert)"},{"value":"drawer","label":"Drawer (seitlich)"}]}', 20),
('element.dialog', 'openEvent',  '{"type":"text","label":"Öffnen-Ereignis","group":"Verhalten","defaultValue":"open-dialog","helpText":"Custom-Event-Name; ein Button/Row-Action öffnet den Dialog per emit_event mit diesem Namen."}', 30),
('element.dialog', 'closeEvent', '{"type":"text","label":"Schließen-Ereignis","group":"Verhalten","advanced":true,"helpText":"Optional: Custom-Event, das den Dialog schließt (z. B. von einer Submit-Aktion emittiert — schließt bei Erfolg)."}', 40),
('element.dialog', 'openOnLoad', '{"type":"boolean","label":"Beim Laden geöffnet","group":"Verhalten","defaultValue":false,"advanced":true}', 50),
('element.dialog', 'width',      '{"type":"text","label":"Maximalbreite","group":"Darstellung","placeholder":"32rem","advanced":true}', 60),
('element.dialog', 'children',   '{"type":"json","label":"Kind-Element-IDs","group":"Inhalt","helpText":"Array von Element-IDs, z. B. [12, 13] — werden im Dialog gerendert (nicht zusätzlich im Seitenlayout platzieren)."}', 70)
ON CONFLICT (scope, field_key) DO UPDATE SET definition = EXCLUDED.definition, sort_order = EXCLUDED.sort_order;

COMMIT;
