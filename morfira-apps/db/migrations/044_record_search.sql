-- 044_record_search.sql
-- B1: global search across the app record store (ADR 0030). The record data source so far only filters
-- per field (`where`/`ilike`); an app-wide search across *all* fields of *all* collections was missing.
-- This migration enables pg_trgm and creates a GIN trigram index on the text representation of the
-- JSONB data, which speeds up the substring search `data::text ILIKE '%…%'` (GET /api/apps/:appId/search).
-- Plus the config_schema of the search element (plugin architecture, coding rule 15).

BEGIN;

-- Substring search (more intuitive than word-based FTS): pg_trgm speeds up ILIKE via GIN.
CREATE EXTENSION IF NOT EXISTS pg_trgm;

CREATE INDEX IF NOT EXISTS idx_application_record_data_trgm
  ON app.application_record USING GIN ((data::text) gin_trgm_ops);

-- element.search — app-wide search field with a result list over the record store.
INSERT INTO app.config_schema (scope, field_key, definition, sort_order) VALUES
('element.search', 'placeholder',  '{"type":"token","label":"Platzhalter","group":"Allgemein","localizable":true,"placeholder":"Suchen …"}', 10),
('element.search', 'collections',  '{"type":"text","label":"Collections","group":"Daten","placeholder":"kunden, projekte","helpText":"Kommagetrennt. Leer → alle Collections der App durchsuchen."}', 20),
('element.search', 'displayField', '{"type":"text","label":"Anzeigefeld","group":"Darstellung","helpText":"Datenfeld, das je Treffer als Titel gezeigt wird (Default: record_key)."}', 30),
('element.search', 'linkTemplate', '{"type":"token","label":"Verlinkung","group":"Verhalten","advanced":true,"placeholder":"/$appSlug/detail?id=${record_key}","helpText":"Optionales Navigationsziel beim Klick auf einen Treffer. Tokens: ${record_key}, ${collection} und Datenfelder."}', 40),
('element.search', 'maxResults',   '{"type":"number","label":"Max. Treffer","group":"Darstellung","defaultValue":25}', 50)
ON CONFLICT (scope, field_key) DO UPDATE SET definition = EXCLUDED.definition, sort_order = EXCLUDED.sort_order;

COMMIT;
