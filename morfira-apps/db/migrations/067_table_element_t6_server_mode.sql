-- Migration 067: Table element T6 — server-side pagination/sorting/filtering (2026-06-26).
-- Pure config_schema data (coding rule 15): options.serverMode loads only the visible
-- page slice from the server (LIMIT/OFFSET + count, sort/filter pushdown onto
-- whitelisted columns). Only for local SQL data sources. No schema change.
-- See TABLE_ELEMENT_ROADMAP.md (T6) and ADR 0005.
BEGIN;

INSERT INTO app.config_schema (scope, field_key, definition, sort_order) VALUES
('element.table', 'options.serverMode', '{"type":"boolean","label":"Serverseitig laden","group":"Daten","advanced":true,"helpText":"Lädt bei großen Datenmengen nur die aktuelle Seite vom Server (Sortierung/Filter/Paginierung serverseitig). Nur für lokale SQL-Datenquellen (kein Connector/Record/API); Basis-Query ohne eigenes LIMIT. Tokens lösen aus params/app/user/sys/flow auf, nicht aus anderen Elementen."}', 157)
ON CONFLICT (scope, field_key) DO UPDATE SET definition = EXCLUDED.definition, sort_order = EXCLUDED.sort_order;

COMMIT;
