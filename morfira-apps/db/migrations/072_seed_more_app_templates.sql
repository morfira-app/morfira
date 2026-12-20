-- 072_seed_more_app_templates.sql
-- More curated mid-market templates for the template library (P1.3, supplements 052). Each
-- template is an appBundleSchema-conformant export bundle (instantiated via importApp) and deliberately
-- uses the most recently built capabilities: the first-class `knowledge` element (P2.5, RAG Q&A) and
-- the record-form+table-CRUD pattern (app record store). Idempotent (WHERE NOT EXISTS on the name).

INSERT INTO app_template (name, description, category, bundle, created_by)
SELECT 'Wissens-Frage', 'RAG-Frage-und-Antwort gegen eine Core-Wissensbasis (knowledge-Element).', 'mittelstand',
  '{"autarkiExport":1,"application":{"slug":"wissens-frage","name":"Wissens-Frage"},"pages":[{"slug":"start","meta":{"title":"Wissens-Frage"},"elements":[{"element_type":"markdown","config":{"content":"## Wissens-Frage\n\nStellen Sie Fragen an Ihre Wissensbasis. Waehlen Sie im Element die gewuenschte Core-Wissensbasis (Setup)."},"sort_order":0},{"element_type":"knowledge","config":{"title":"Frage an die Wissensbasis"},"sort_order":1}]}]}'::jsonb,
  'system'
WHERE NOT EXISTS (SELECT 1 FROM app_template WHERE name = 'Wissens-Frage');

INSERT INTO app_template (name, description, category, bundle, created_by)
SELECT 'Kontaktverwaltung', 'Kontakte anlegen und als Liste verwalten (Anlege-Formular + Tabelle).', 'mittelstand',
  '{"autarkiExport":1,"application":{"slug":"kontakte","name":"Kontaktverwaltung"},"pages":[{"slug":"neu","meta":{"title":"Kontakt anlegen"},"elements":[{"element_type":"markdown","config":{"content":"## Kontakt anlegen"},"sort_order":0},{"element_type":"record-form","config":{"collection":"kontakte"},"sort_order":1}]},{"slug":"liste","meta":{"title":"Kontakte"},"elements":[{"element_type":"table","config":{},"data_source":{"type":"record","collection":"kontakte"},"sort_order":0}]}]}'::jsonb,
  'system'
WHERE NOT EXISTS (SELECT 1 FROM app_template WHERE name = 'Kontaktverwaltung');
