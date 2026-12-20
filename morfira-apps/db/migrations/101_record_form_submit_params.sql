-- Migration 101: record-form `submitParams` — fixed extra params for the submit action.
-- Unlocks actions in fragments (follow-up slice to B8/ADR 0062): a fragment `record-form` passes, besides
-- the field values, a pinned value (e.g. the instance parameter `resource`) to a SHARED action
-- (`crud::create`) — the same action serves every resource, the reference selects it via `${param.resource}`.
-- Token-resolved via ctx.resolve, merged last (beats a field of the same name). Runtime in RecordFormElement.tsx.
BEGIN;

INSERT INTO app.config_schema (scope, field_key, definition, sort_order) VALUES
('element.record-form', 'submitParams', '{"type":"json","label":"Feste Submit-params","group":"Daten","advanced":true,"helpText":"Optional: {\"key\":\"wert\"}-Paare, die zusätzlich zu den Feldwerten an die Submit-Action gehen (Token-aufgelöst, z. B. \"${params.x}\"). Werden zuletzt gemergt und schlagen ein gleichnamiges Formularfeld — für gepinnte Werte wie den Fragment-Instanz-Parameter resource."}', 36)
ON CONFLICT (scope, field_key) DO NOTHING;

COMMIT;
