-- Migration 094: new `diff` element (B1) — shows a line diff (unified) of two values.
-- Each side comes from an element ref (reactive, e.g. an action result via resultMappings)
-- or from a token text. Objects are compared as pretty JSON. Read-only, pure LCS.
BEGIN;

INSERT INTO app.config_schema (scope, field_key, definition, sort_order) VALUES
('element.diff', 'title',     '{"type":"text","label":"Titel","group":"Allgemein","helpText":"Kopfzeile über dem Diff (Token erlaubt)."}', 10),
('element.diff', 'beforeRef', '{"type":"text","label":"Alt: Wert-Referenz","group":"Daten","helpText":"Ref-Name eines Elements/Ergebnis-Vars für die linke (alte) Seite. Objekte werden als JSON verglichen."}', 20),
('element.diff', 'afterRef',  '{"type":"text","label":"Neu: Wert-Referenz","group":"Daten","helpText":"Ref-Name eines Elements/Ergebnis-Vars für die rechte (neue) Seite."}', 30),
('element.diff', 'before',    '{"type":"text","label":"Alt: Text (statt Referenz)","group":"Daten","advanced":true,"helpText":"Direkter Text/Token für die linke Seite, falls keine Referenz gesetzt ist."}', 40),
('element.diff', 'after',     '{"type":"text","label":"Neu: Text (statt Referenz)","group":"Daten","advanced":true,"helpText":"Direkter Text/Token für die rechte Seite."}', 50)
ON CONFLICT (scope, field_key) DO UPDATE SET definition = EXCLUDED.definition, sort_order = EXCLUDED.sort_order;

COMMIT;
