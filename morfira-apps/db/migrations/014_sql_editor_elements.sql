-- Migration 014: config_schema seed data for the `sql-editor` and `sql-builder` element types.
-- Dialect-aware textual SQL editor + graphical multi-table builder. Both run read-only
-- (SELECT/WITH) via the RBAC-gated route POST /api/apps/:appId/query. Pure data — no
-- renderer/editor code (plugin architecture, coding rule 15). `dialect` controls highlighting +
-- SQL generation in the viewer; `connectorId` selects an external data source (otherwise local pool).
BEGIN;

INSERT INTO app.config_schema (scope, field_key, definition, sort_order) VALUES
('element.sql-editor', 'connectorId',  '{"type":"number","label":"Connector-ID","group":"Datenquelle","advanced":true,"helpText":"Optional: ID eines externen Connectors. Leer = lokale Datenbank."}', 10),
('element.sql-editor', 'dialect',      '{"type":"select","label":"SQL-Dialekt","group":"Datenquelle","defaultValue":"postgres","options":[{"value":"postgres","label":"PostgreSQL"},{"value":"mysql","label":"MySQL"},{"value":"mssql","label":"SQL Server"}]}', 20),
('element.sql-editor', 'query',        '{"type":"text","label":"Start-SQL","group":"Abfrage","helpText":"Vorbelegtes SELECT. Nutzer können es zur Laufzeit anpassen (read-only)."}', 30),
('element.sql-editor', 'resultLimit',  '{"type":"number","label":"Zeilen-Limit","group":"Abfrage","defaultValue":200,"advanced":true,"helpText":"Maximale Anzahl zurückgegebener Zeilen (max. 1000)."}', 40),
('element.sql-editor', 'autoRun',      '{"type":"boolean","label":"Automatisch ausführen","group":"Verhalten","defaultValue":false,"helpText":"Führt das Start-SQL beim Laden aus."}', 50),

('element.sql-builder', 'connectorId', '{"type":"number","label":"Connector-ID","group":"Datenquelle","advanced":true,"helpText":"Optional: ID eines externen Connectors. Leer = lokale Datenbank."}', 10),
('element.sql-builder', 'dialect',     '{"type":"select","label":"SQL-Dialekt","group":"Datenquelle","defaultValue":"postgres","options":[{"value":"postgres","label":"PostgreSQL"},{"value":"mysql","label":"MySQL"},{"value":"mssql","label":"SQL Server"}]}', 20),
('element.sql-builder', 'model',       '{"type":"json","label":"Abfrage-Modell","group":"Abfrage","advanced":true,"helpText":"Visuelles Query-Modell (Tabellen, Joins, Spalten, Filter). Wird üblicherweise im Builder zur Laufzeit erstellt."}', 30),
('element.sql-builder', 'resultLimit', '{"type":"number","label":"Zeilen-Limit","group":"Abfrage","defaultValue":200,"advanced":true,"helpText":"Maximale Anzahl zurückgegebener Zeilen (max. 1000)."}', 40)
ON CONFLICT (scope, field_key) DO UPDATE SET definition = EXCLUDED.definition, sort_order = EXCLUDED.sort_order;

COMMIT;
