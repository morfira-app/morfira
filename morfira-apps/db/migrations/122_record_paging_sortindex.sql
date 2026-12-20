-- 122_record_paging_sortindex.sql
-- ADR 0078: server-side paging for `record` data sources. This migration creates the one index
-- that spike V3 proved worthwhile.
--
-- Measured on 100,000 records of one collection (Postgres 16, spike of 2026-08-19):
--
--   ORDER BY updated_at DESC LIMIT 25   without index:  76 ms (parallel seq scan + top-N heapsort)
--                                        with index:  0.10 ms (index scan)
--
-- This is the **default sort** of every record source — it applies whenever nobody has chosen a
-- column, that is, in the normal case. The existing index (app_id, collection) does not
-- support it: it finds the collection, but the sort then has to run over all of its rows.
--
-- Why only this one: an expression index on `(data->>'feld')` speeds up sorting by
-- a freely chosen data field by a similar amount (103 ms → 0.18 ms), but it applies per field. Which
-- fields those are is only known to the application — and an index per column per collection would be DDL at
-- runtime. Without it, sorting costs around 100 ms at 100,000 rows; that is bearable and
-- better honestly slow than secretly capped. If it does not stay bearable, the expression index is
-- a targeted follow-up, not a rebuild.
--
-- The GIN index from migration 034 does not help with any of this: `jsonb_ops` serves `@>`, not
-- `data->>'feld' = …` (measured: seq scan, 51 ms). That is not a shortcoming of this migration, but
-- the reason why filtering still runs sequentially.

BEGIN;

CREATE INDEX IF NOT EXISTS idx_application_record_collection_updated
  ON app.application_record (app_id, collection, updated_at DESC);

-- The help text of server mode expressly excluded `record` (“kein Connector/Record/API” — no connector/record/API) —
-- and was already wrong before this change, because `api` had been added with B3. It now states what
-- applies, and the one case that still does not work (foreign connector dialects).
-- (One transaction since 2026-12: the runner rejects a second BEGIN … COMMIT block. Same effect;
-- instances that already applied this file do not run it again.)

UPDATE app.config_schema
   SET definition = jsonb_set(definition, '{helpText}', to_jsonb(
         'Lädt bei großen Datenmengen nur die aktuelle Seite vom Server (Sortierung/Filter/Paginierung serverseitig). Möglich für lokale SQL-, Tabellen- (record) und API-Datenquellen — nicht für externe Connector-Quellen. Basis-Query ohne eigenes LIMIT. Tokens lösen aus params/app/user/sys/flow auf, nicht aus anderen Elementen. Footer-Aggregate und die Auswahlwerte der select-Filter rechnet in diesem Fall der Server über den **gesamten** gefilterten Bestand — sonst zeigte der Fuß die Summe der aktuellen Seite und der Filter nur die Werte, die ohnehin zu sehen sind. Bei einer Tabellen-Datenquelle ist das zugleich der einzige Weg, mehr als 1000 Zeilen vollständig zu sehen: Ohne ihn kappt der Lesepfad stillschweigend.'::text))
 WHERE scope = 'element.table' AND field_key = 'options.serverMode';

COMMIT;
