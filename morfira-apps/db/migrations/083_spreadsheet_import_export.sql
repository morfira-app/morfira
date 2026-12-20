-- Migration 083: import/export of the 'spreadsheet' element (ADR 0051, extension stage C).
-- Import via the file parser registry (csv/json/new: xlsx via exceljs — the same library as
-- the excel_export step), runtime endpoint POST /api/apps/:appId/parse-table (RBAC editor +
-- features.fileUploads); export as CSV client-side. Only one switch — no editor code.
BEGIN;

INSERT INTO app.config_schema (scope, field_key, definition, sort_order) VALUES
('element.spreadsheet', 'allowImportExport', '{"type":"boolean","label":"Import/Export-Knöpfe","group":"Bearbeiten","defaultValue":true,"helpText":"Importieren (CSV, JSON, Excel/XLSX — ersetzt das aktive Blatt; erste Zeile = Spaltennamen) und CSV-Export in der Toolbar. Import erfordert Bearbeiten-Rechte und das fileUploads-Modul."}', 97)
ON CONFLICT (scope, field_key) DO UPDATE SET definition = EXCLUDED.definition, sort_order = EXCLUDED.sort_order;

COMMIT;
