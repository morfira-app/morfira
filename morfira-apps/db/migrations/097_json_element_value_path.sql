-- Migration 097: `json` element field `valuePath` — optional dot path into the `valueRef` value before
-- display (e.g. `body.security_findings`, to show only the relevant partial structure from an
-- http_request envelope). Analogous to `diff.beforePath`/`afterPath`.
BEGIN;

INSERT INTO app.config_schema (scope, field_key, definition, sort_order) VALUES
('element.json', 'valuePath', '{"type":"text","label":"Pfad in den Wert","group":"Daten","advanced":true,"helpText":"Optionaler Punkt-Pfad in den valueRef-Wert vor der Anzeige, z. B. body.security_findings (strippt einen Action-Envelope)."}', 40)
ON CONFLICT (scope, field_key) DO UPDATE SET definition = EXCLUDED.definition, sort_order = EXCLUDED.sort_order;

COMMIT;
