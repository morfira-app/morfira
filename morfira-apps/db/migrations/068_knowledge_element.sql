-- Migration 068: 'knowledge' element — Q&A against a Core knowledge base (RAG setup)
-- Schema-driven element (ADR 0002): the config fields live as config_schema rows, the
-- editor generates the form from them. The element uses the existing OpenAI-compatible
-- Core seam via POST /api/apps/:appId/ai/chat (`model` = knowledge base) — no new integration path.
BEGIN;

INSERT INTO app.config_schema (scope, field_key, definition, sort_order) VALUES
('element.knowledge', 'title',         '{"type":"token","label":"Titel","group":"Allgemein","localizable":true}', 10),
('element.knowledge', 'knowledgeBase', '{"type":"text","label":"Wissensbasis (Core-Setup)","group":"KI","helpText":"Name eines RAG-Setups in autarKI Core (Verbindungen → Modelle). Leer = instanzweites Standardmodell."}', 20),
('element.knowledge', 'placeholder',   '{"type":"token","label":"Platzhalter","group":"Darstellung","localizable":true,"advanced":true}', 30),
('element.knowledge', 'emptyText',     '{"type":"token","label":"Leertext","group":"Darstellung","localizable":true,"advanced":true}', 40),
('element.knowledge', 'maxHeight',     '{"type":"text","label":"Maximale Höhe","group":"Darstellung","defaultValue":"400px","placeholder":"400px","advanced":true}', 50),
('element.knowledge', 'temperature',   '{"type":"number","label":"Temperatur","group":"KI","advanced":true,"helpText":"0–1; niedriger = faktentreuer."}', 60)
ON CONFLICT (scope, field_key) DO UPDATE SET definition = EXCLUDED.definition, sort_order = EXCLUDED.sort_order;

COMMIT;
