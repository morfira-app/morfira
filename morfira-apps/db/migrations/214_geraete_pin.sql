-- 214 — Shared device with personal PIN (ADR 0328).
--
-- A construction-site tablet signs in once as a **device** (an account of kind `geraet`). Whoever works
-- on it picks themselves via a tile and confirms with their **PIN**; the session then acts as
-- that person, never with admin rights. Which people a device offers is in
-- `device_person`, together with failed attempts per device and person: after five wrong PINs the PIN
-- of this person on this device is valid again only after a sign-in with password.
--
-- `audit_log.device` records on which device a person acted (spike V5: “Audit trägt
-- Person und Gerät” (audit carries person and device)). It is written at the one place `logAudit`, from the request context.
--
-- Secrets tables: `user_account` now also carries the PIN hash and is already locked for `app_reader`
-- (mig. 199); `device_person` is added — the same list is in scripts/db/rollen.sql.

BEGIN;

ALTER TABLE app.user_account
  ADD COLUMN IF NOT EXISTS kind TEXT NOT NULL DEFAULT 'person',
  ADD COLUMN IF NOT EXISTS pin_hash TEXT,
  ADD COLUMN IF NOT EXISTS pin_changed_at TIMESTAMPTZ;

DO $$
BEGIN
  IF NOT EXISTS (SELECT 1 FROM pg_constraint WHERE conname = 'user_account_kind') THEN
    ALTER TABLE app.user_account
      ADD CONSTRAINT user_account_kind CHECK (kind IN ('person', 'geraet'));
  END IF;
  -- A device is never admin and has no PIN: it only shows the person selection.
  IF NOT EXISTS (SELECT 1 FROM pg_constraint WHERE conname = 'user_account_geraet_schlicht') THEN
    ALTER TABLE app.user_account
      ADD CONSTRAINT user_account_geraet_schlicht
      CHECK (kind = 'person' OR (NOT is_admin AND NOT is_super_admin AND pin_hash IS NULL));
  END IF;
END $$;

CREATE TABLE IF NOT EXISTS app.device_person (
  device_id      INTEGER NOT NULL REFERENCES app.user_account (id) ON DELETE CASCADE,
  person_id      INTEGER NOT NULL REFERENCES app.user_account (id) ON DELETE CASCADE,
  failed_pins    INTEGER NOT NULL DEFAULT 0,
  pin_blocked    BOOLEAN NOT NULL DEFAULT false,
  last_failed_at TIMESTAMPTZ,
  last_used_at   TIMESTAMPTZ,
  created_by     TEXT,
  created_at     TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  PRIMARY KEY (device_id, person_id),
  CONSTRAINT device_person_nicht_selbst CHECK (device_id <> person_id)
);

CREATE INDEX IF NOT EXISTS device_person_person ON app.device_person (person_id);

ALTER TABLE app.audit_log ADD COLUMN IF NOT EXISTS device TEXT;

DO $$
BEGIN
  IF EXISTS (SELECT 1 FROM pg_roles WHERE rolname = 'app_reader') THEN
    REVOKE ALL ON app.device_person FROM app_reader;
  END IF;
END $$;

COMMIT;
