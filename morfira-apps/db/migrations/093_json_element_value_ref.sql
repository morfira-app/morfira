-- Migration 093: `json` element field `valueRef` — read-only display of a registered element
-- value (e.g. an action result that a run_action `resultMappings` routes here) instead of
-- its own data source. Closes the “show row action result” gap (MCP test/discover):
-- the test/discover action writes its result into a `resultKey` var, the row action maps it
-- onto this ref, the `json` element shows it live.
BEGIN;

INSERT INTO app.config_schema (scope, field_key, definition, sort_order) VALUES
('element.json', 'valueRef', '{"type":"text","label":"Wert-Referenz (Action-Ergebnis)","group":"Daten","advanced":true,"helpText":"Optional. Ref-Name eines Elements/Ergebnis-Vars: zeigt dessen live registrierten Wert (z. B. via run_action resultMappings) statt der eigenen Datenquelle."}', 30)
ON CONFLICT (scope, field_key) DO UPDATE SET definition = EXCLUDED.definition, sort_order = EXCLUDED.sort_order;

COMMIT;
