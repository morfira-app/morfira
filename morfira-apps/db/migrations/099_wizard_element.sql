-- Migration 099: new `wizard` element (B5) — guided multi-step layout (stepper). Each step
-- holds a list of child element IDs (like tabs/container); next/back navigate, a progress
-- indicator on top. Pure navigation container — the inputs publish to page.elements, the
-- submit step contains the submit element.
BEGIN;

INSERT INTO app.config_schema (scope, field_key, definition, sort_order) VALUES
('element.wizard', 'title', '{"type":"text","label":"Titel","group":"Allgemein","helpText":"Optionale Kopfzeile (Token erlaubt)."}', 10),
('element.wizard', 'steps', '{"type":"json","label":"Schritte","group":"Struktur","helpText":"Array von Schritten: [{\"label\":\"Identität\",\"children\":[3,4]}] — children sind die Element-IDs des Schritts."}', 20)
ON CONFLICT (scope, field_key) DO UPDATE SET definition = EXCLUDED.definition, sort_order = EXCLUDED.sort_order;

COMMIT;
