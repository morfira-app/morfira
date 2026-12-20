-- Migration 054: per-function model choice for the AI elements (ai-chat, ai-summary)
-- Adds an optional `model` config field to both runtime AI elements — analogous to the `model` field
-- of the ai_* action/workflow steps. Empty ⇒ instance-wide default model (`ai.default_model`, mig. 053).
-- The value travels as `model` in the `/ai/chat`(/stream) request → `runChat` → `createChatMessage(params.model)`.
-- Text type: the admin enters a model name registered in Morfira Core (Connections → Models).
BEGIN;

INSERT INTO app.config_schema (scope, field_key, definition, sort_order) VALUES
('element.ai-chat',    'model', '{"type":"text","label":"Modell","group":"KI","advanced":true,"helpText":"In autarKI Core registrierter Modellname (leer = Standardmodell)."}', 75),
('element.ai-summary', 'model', '{"type":"text","label":"Modell","group":"KI","advanced":true,"helpText":"In autarKI Core registrierter Modellname (leer = Standardmodell)."}', 55)
ON CONFLICT (scope, field_key) DO NOTHING;

COMMIT;
