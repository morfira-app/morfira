-- Migration 102: record-form `submitAsBody` — all field values as ONE JSON param to the submit action.
-- Core of the reusable CRUD fragment (ADR 0062): a TYPED form drives a GENERIC,
-- shared action that inserts the body via bodyJson {"$fromJson":"${params.<name>}"} — the same
-- create action serves every resource, the body comes per instance from its fields. Runtime in
-- RecordFormElement.tsx.
BEGIN;

INSERT INTO app.config_schema (scope, field_key, definition, sort_order) VALUES
('element.record-form', 'submitAsBody', '{"type":"text","label":"Felder als ein JSON-param","group":"Daten","advanced":true,"helpText":"Optional: param-Name. Alle Feldwerte werden als ein JSON-String unter diesem param an die Submit-Action gegeben (statt jedes Feld einzeln) — fuer eine generische Action mit bodyJson {\"$fromJson\":\"${params.<name>}\"}. Genutzt vom wiederverwendbaren CRUD-Fragment."}', 37)
ON CONFLICT (scope, field_key) DO NOTHING;

COMMIT;
