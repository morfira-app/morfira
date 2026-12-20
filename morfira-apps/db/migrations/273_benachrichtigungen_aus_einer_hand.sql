-- 273_benachrichtigungen_aus_einer_hand.sql
-- Notifications from one hand: Morfira delivers, the Core reports to Morfira
-- (ADR 0465, Core ADR-073).
--
-- 1. `core_ereignis` — the Core's events, fetched via `GET /v1/morfira/events`. One row per event
--    with its identifier in the Core (`core_id`, unique: a second fetch creates nothing) and what
--    Morfira did with it (`zustellung`, delivery). The fetch marker is the highest `core_id` — no
--    second store that could drift from the table (like migration 272). `alarm_key` carries the key
--    of an operations alarm; debouncing asks whether one under the same key already went out in the
--    last 24 hours — across a restart.
--
--      zustellung  offen       created, not yet handled (a restart in between picks it up)
--                  alarm       sent out as an operations alarm (mail to the recipient list, `ops:alert`)
--                  meldung     into the bell of the instance admins
--                  protokoll   only recorded (the list says: wake nobody)
--                  entprellt   the same alarm already went out in the last 24 hours
--                  verspaetet  older than the delivery deadline when fetched (first fetch, long outage)
--                  unbekannt   an event that this version of Morfira cannot assign
--
-- 2. The recipient list: `ops.alertEmails` (JSON list) next to the single address `ops.alertEmail`. The
--    existing value becomes the first entry. `ops.alertEmail` stays as a mirror of the first entry —
--    an older backend (rollback) keeps reading it and at least alerts that address.

BEGIN;

CREATE TABLE IF NOT EXISTS app.core_ereignis (
  id            BIGSERIAL PRIMARY KEY,
  core_id       BIGINT NOT NULL,
  event         TEXT NOT NULL,
  payload       JSONB NOT NULL DEFAULT '{}'::jsonb,
  core_at       TIMESTAMPTZ NOT NULL,
  empfangen_am  TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  zustellung    TEXT NOT NULL DEFAULT 'offen',
  alarm_key     TEXT,
  CONSTRAINT core_ereignis_core_id_eindeutig UNIQUE (core_id),
  CONSTRAINT core_ereignis_zustellung CHECK (zustellung IN (
    'offen', 'alarm', 'meldung', 'protokoll', 'entprellt', 'verspaetet', 'unbekannt'
  ))
);

CREATE INDEX IF NOT EXISTS idx_core_ereignis_offen
  ON app.core_ereignis (core_id) WHERE zustellung = 'offen';
CREATE INDEX IF NOT EXISTS idx_core_ereignis_alarm
  ON app.core_ereignis (alarm_key, empfangen_am DESC) WHERE alarm_key IS NOT NULL;
CREATE INDEX IF NOT EXISTS idx_core_ereignis_event
  ON app.core_ereignis (event, core_at DESC);

COMMENT ON TABLE app.core_ereignis IS
  'Ereignisse des Core, abgeholt über GET /v1/morfira/events und von Morfira zugestellt (ADR 0465).';

-- The reader role for authored SQL (`app_reader`) does not see the table: it names who requests which
-- approval and which source fails — information for instance admins. The same list is in
-- scripts/db/rollen.sql (guard: rollen-reihenfolge-pg.test.ts).
DO $$
BEGIN
  IF EXISTS (SELECT 1 FROM pg_roles WHERE rolname = 'app_reader') THEN
    REVOKE ALL ON app.core_ereignis FROM app_reader;
  END IF;
END $$;

INSERT INTO app.instance_setting (key, value, updated_by)
SELECT 'ops.alertEmails', json_build_array(value)::text, 'migration:273'
  FROM app.instance_setting
 WHERE key = 'ops.alertEmail' AND btrim(value) <> ''
ON CONFLICT (key) DO NOTHING;

COMMIT;
