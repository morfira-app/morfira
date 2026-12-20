-- 052_seed_app_templates.sql
-- Seeds mid-market templates for the template library (R9, extension idea 3). Each template
-- is an appBundleSchema-conformant export bundle and is instantiated into
-- a new app through the same importApp machinery. Idempotent (WHERE NOT EXISTS on the name), so that a repeated
-- run creates no duplicates. Table `app_template` is flat/global (schema public, as in ops.ts).

INSERT INTO app_template (name, description, category, bundle, created_by)
SELECT 'Wissens-Assistent', 'Chat-Assistent auf der eigenen Wissensbasis (RAG-fähig).', 'mittelstand',
  '{"autarkiExport":1,"application":{"slug":"wissens-assistent","name":"Wissens-Assistent"},"pages":[{"slug":"start","meta":{"title":"Wissens-Assistent"},"elements":[{"element_type":"markdown","config":{"content":"## Wissens-Assistent\n\nStellen Sie Fragen an Ihre eigene Wissensbasis."},"sort_order":0},{"element_type":"ai-chat","config":{"title":"Assistent"},"sort_order":1}]}]}'::jsonb,
  'system'
WHERE NOT EXISTS (SELECT 1 FROM app_template WHERE name = 'Wissens-Assistent');

INSERT INTO app_template (name, description, category, bundle, created_by)
SELECT 'Antrags-Workflow', 'Internes Antrags-Formular mit Uebersicht der eingereichten Antraege.', 'mittelstand',
  '{"autarkiExport":1,"application":{"slug":"antrag","name":"Antrags-Workflow"},"pages":[{"slug":"antrag","meta":{"title":"Antrag stellen"},"elements":[{"element_type":"markdown","config":{"content":"## Antrag stellen"},"sort_order":0},{"element_type":"record-form","config":{"collection":"antraege"},"sort_order":1}]},{"slug":"uebersicht","meta":{"title":"Uebersicht"},"elements":[{"element_type":"table","config":{},"data_source":{"type":"record","collection":"antraege"},"sort_order":0}]}]}'::jsonb,
  'system'
WHERE NOT EXISTS (SELECT 1 FROM app_template WHERE name = 'Antrags-Workflow');

INSERT INTO app_template (name, description, category, bundle, created_by)
SELECT 'KPI-Dashboard', 'Kennzahlen-Dashboard mit KPI-Kachel und Diagramm.', 'mittelstand',
  '{"autarkiExport":1,"application":{"slug":"kpi-dashboard","name":"KPI-Dashboard"},"pages":[{"slug":"dashboard","meta":{"title":"Dashboard"},"elements":[{"element_type":"kpi","config":{"label":"Kennzahl"},"sort_order":0},{"element_type":"chart","config":{},"sort_order":1}]}]}'::jsonb,
  'system'
WHERE NOT EXISTS (SELECT 1 FROM app_template WHERE name = 'KPI-Dashboard');
