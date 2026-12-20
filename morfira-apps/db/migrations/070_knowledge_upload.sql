-- Migration 070: knowledge element — optional file upload into the knowledge base
-- If the builder sets 'uploadActionId', the element shows a file upload: the file goes through the
-- existing end-user resource upload (POST /:appId/resources) and is then handed to the configured
-- action (load_resource + http_request → Core's ingestion) — the documented, seam-conformant
-- Apps→Core ingestion path, no new integration path.
BEGIN;

INSERT INTO app.config_schema (scope, field_key, definition, sort_order) VALUES
('element.knowledge', 'uploadActionId', '{"type":"number","label":"Upload-Aktion (ID)","group":"Upload","advanced":true,"helpText":"Aktion, die eine hochgeladene Datei in die Wissensbasis aufnimmt (z. B. load_resource + http_request an Cores Ingestion). Leer = kein Upload."}', 70)
ON CONFLICT (scope, field_key) DO UPDATE SET definition = EXCLUDED.definition, sort_order = EXCLUDED.sort_order;

COMMIT;
