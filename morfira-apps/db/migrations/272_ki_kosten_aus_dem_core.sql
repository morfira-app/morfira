-- 272_ki_kosten_aus_dem_core.sql
-- AI costs without double counting: the Core's own runs in `ai_usage` (ADR 0463, Core ADR-071).
--
-- Morfira leads the counting: every call through `llm-client.ts` is in `ai_usage` (ADR 0180), including
-- one that goes to the provider via the Core. What the Core triggers **itself** — heartbeats of its
-- agents, third-party MCP access, internal calls, the administration — Morfira never saw. Since
-- ADR-071 the Core books every booking with its origin; Morfira periodically fetches those without
-- origin `apps` and creates one row per booking:
--
--   `source`          `apps` (everything so far, default) | `core` (fetched).
--   `core_booking_id` the booking's identifier in the Core (`agent_runs:<uuid>` …) — unique, so a
--                     second fetch of the same booking creates nothing; only and always with `core`.
--
-- The fetch marker is the most recently fetched row itself (timestamp + identifier) — no second
-- store that could drift from the table. Hence the index on `(created_at, core_booking_id)`
-- over the Core rows only.
--
-- Purely additive: the column has a default, existing rows are `apps`. An older backend keeps
-- writing without knowing the columns.

BEGIN;

ALTER TABLE app.ai_usage ADD COLUMN IF NOT EXISTS source TEXT NOT NULL DEFAULT 'apps';
ALTER TABLE app.ai_usage ADD COLUMN IF NOT EXISTS core_booking_id TEXT;

ALTER TABLE app.ai_usage DROP CONSTRAINT IF EXISTS ai_usage_source;
ALTER TABLE app.ai_usage ADD CONSTRAINT ai_usage_source
  CHECK (source IN ('apps', 'core') AND (source = 'core') = (core_booking_id IS NOT NULL));

CREATE UNIQUE INDEX IF NOT EXISTS uq_ai_usage_core_booking
  ON app.ai_usage (core_booking_id) WHERE core_booking_id IS NOT NULL;
CREATE INDEX IF NOT EXISTS idx_ai_usage_core_marke
  ON app.ai_usage (created_at DESC, core_booking_id DESC) WHERE source = 'core';

COMMENT ON COLUMN app.ai_usage.source IS
  'Wer gezählt hat: apps = die Zählstelle llm-client.ts, core = eine eigene Buchung des Core, '
  'abgeholt über GET /v1/morfira/usage (ADR 0463, Core ADR-071).';
COMMENT ON COLUMN app.ai_usage.core_booking_id IS
  'Kennung der Buchung im Core (agent_runs:<uuid>, chat_history:<uuid>, council_runs:<uuid>) — '
  'eindeutig, damit ein zweiter Abruf nichts doppelt anlegt.';

COMMIT;
