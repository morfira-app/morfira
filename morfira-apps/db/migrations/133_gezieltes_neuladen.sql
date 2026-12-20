-- 133_gezieltes_neuladen.sql
-- “Daten neu laden” (reload data) on the button so far reloaded **everything**: every data source of the page. On a page
-- with four sources one click cost four fetches, and whoever only wanted to refresh their hit list
-- had to take the detour via an event and a UI rule (ADR 0114).
--
-- `action.targetRefs` names the elements that are meant. Empty stays what it was: everything — no
-- existing button changes its behavior.
--
-- Classification per rule 15l: slot “Verhalten” (behavior) like the other `action.*` fields, `dependsOn` on the
-- action type, `sort_order` 5025 in the number range of the slot — directly after `action.url`, so that it sits with
-- the type-dependent fields and not behind `disabled`.

BEGIN;

INSERT INTO app.config_schema (scope, field_key, definition, sort_order) VALUES
('element.button', 'action.targetRefs',
 '{"type":"text","label":"Diese Elemente neu laden","group":"Verhalten","rank":"normal","sortOrder":5025,"dependsOn":{"field":"action.type","value":"reload_data"},"placeholder":"treffer, details","helpText":"Namen der Elemente, die neu geladen werden sollen — mehrere durch Komma getrennt. Leer lässt jede Datenquelle der Seite neu laden."}', 5025)
ON CONFLICT (scope, field_key) DO UPDATE
  SET definition = EXCLUDED.definition, sort_order = EXCLUDED.sort_order;

COMMIT;
