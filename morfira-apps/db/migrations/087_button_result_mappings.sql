-- 087: button run_action — result backflow (resultMappings).
-- Result variables of an action (step resultKeys) flow back into page elements after a
-- successful run: object varKey → element ref, applied client-side via
-- ctx.register; dependent data sources reload granularly (ADR 0009/0013).

BEGIN;

INSERT INTO app.config_schema (scope, field_key, definition, sort_order) VALUES
('element.button', 'action.resultMappings', '{"type":"json","label":"Ergebnis → Elemente","group":"Verhalten","dependsOn":{"field":"action.type","value":"run_action"},"placeholder":"{\"NEW_ID\":\"detail\"}","helpText":"Objekt Ergebnis-Variable → Element-Ref: schreibt Ergebnis-Variablen der Aktion nach dem Lauf in Seiten-Elemente; abhängige Datenquellen laden neu"}', 46)
ON CONFLICT (scope, field_key) DO UPDATE SET definition = EXCLUDED.definition, sort_order = EXCLUDED.sort_order;

COMMIT;
