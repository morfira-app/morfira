-- 041_file_upload_storage.sql
-- A2: the file-upload element can now persist uploaded files server-side
-- (app record store attachments/document storage) instead of only keeping them client-side as a DataURL.
-- Pure data — new config_schema row for the storage mode (plugin architecture, coding rule 15).
-- Default stays `inline` (backward compatible); `server` uploads via POST /api/apps/:appId/resources.

BEGIN;

INSERT INTO app.config_schema (scope, field_key, definition, sort_order) VALUES
('element.file-upload', 'storage', '{"type":"select","label":"Speicherort","group":"Verhalten","defaultValue":"inline","options":[{"value":"inline","label":"Nur im Browser (DataURL)"},{"value":"server","label":"Server (Ressource speichern)"}],"helpText":"Server: Datei wird dauerhaft abgelegt, der Wert ist die Ressourcen-URL (für Anhänge an Datensätze)."}', 25)
ON CONFLICT (scope, field_key) DO UPDATE SET definition = EXCLUDED.definition, sort_order = EXCLUDED.sort_order;

COMMIT;
