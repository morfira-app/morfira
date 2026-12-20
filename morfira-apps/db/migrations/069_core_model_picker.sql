-- Migration 069: Core model picker instead of text input for the AI model config fields
-- New config_schema field type `core-model` (ConfigForm renders the shared <ModelSelect>, which
-- loads Core's /api/admin/ai/models — models AND RAG setups, grouped). Lifts the `knowledge`
-- element (knowledge base) as well as ai-chat/ai-summary (model) from free text to the dropdown. No
-- new endpoint — ModelSelect/`/api/admin/ai/models` already exist.
BEGIN;

INSERT INTO app.config_schema (scope, field_key, definition, sort_order) VALUES
('element.knowledge', 'knowledgeBase', '{"type":"core-model","label":"Wissensbasis (Core-Setup)","group":"KI","helpText":"RAG-Setup in autarKI Core wählen (leer = instanzweites Standardmodell)."}', 20),
('element.ai-chat',    'model', '{"type":"core-model","label":"Modell","group":"KI","advanced":true,"helpText":"Modell/Setup in autarKI Core wählen (leer = Standardmodell)."}', 75),
('element.ai-summary', 'model', '{"type":"core-model","label":"Modell","group":"KI","advanced":true,"helpText":"Modell/Setup in autarKI Core wählen (leer = Standardmodell)."}', 55)
ON CONFLICT (scope, field_key) DO UPDATE SET definition = EXCLUDED.definition, sort_order = EXCLUDED.sort_order;

COMMIT;
