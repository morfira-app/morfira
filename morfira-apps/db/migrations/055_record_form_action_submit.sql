-- Migration 055: record-form capability — submit to an action (instead of the app record store) + password field
-- Unlocks in the page builder what dogfooding (Core admin as an Apps app) unlocked: a form
-- can trigger an action with its field values (+ page params) → serves any external API (e.g. via
-- http_request). Field type `password` = write-only secret (never prefilled). Runtime in RecordFormElement.tsx.
BEGIN;

INSERT INTO app.config_schema (scope, field_key, definition, sort_order) VALUES
('element.record-form', 'submitActionId', '{"type":"number","label":"Submit-Action (statt Collection)","group":"Daten","advanced":true,"helpText":"Optional: ID einer Aktion, die beim Absenden mit den Feldwerten (+ Seiten-params) als params läuft — z. B. ein http_request an eine externe API. Ohne Collection nutzbar."}', 35)
ON CONFLICT (scope, field_key) DO NOTHING;

-- Extend the `fields` help text with the new type `password` (write-only).
UPDATE app.config_schema
SET definition = '{"type":"json","label":"Felder (Override)","group":"Daten","advanced":true,"helpText":"Optional. Leer lassen → Felder kommen aus dem Collection-Schema. Sonst: [{\"name\":\"…\",\"label\":\"…\",\"type\":\"text|number|boolean|date|datetime|select|textarea|password\",\"required\":true,\"options\":[\"…\"]}]. type=password ⇒ write-only Secret (nie vorbefüllt)."}'
WHERE scope = 'element.record-form' AND field_key = 'fields';

COMMIT;
