-- 327_konto_zweiter_faktor.sql
-- Second factor for local accounts (README limitation “no second factor for local accounts”,
-- ADR 0616): a time-based code from an authenticator app (TOTP) on top of the password.
--
-- The secret stays with the account, encrypted with the instance key (SECRETS_KEY) — not in the
-- shared secret store, whose global entries app authors can resolve. `totp_set_at` switches the
-- factor on: a secret without it is a setup that was started and never confirmed. `totp_last_step`
-- is the time step of the last accepted code, so that every code is valid exactly once.
--
-- The table is closed to `app_reader` as a whole (mig. 199, scripts/db/rollen.sql) — the new
-- columns inherit that.

BEGIN;

ALTER TABLE app.user_account
  ADD COLUMN IF NOT EXISTS totp_secret TEXT,
  ADD COLUMN IF NOT EXISTS totp_set_at TIMESTAMPTZ,
  ADD COLUMN IF NOT EXISTS totp_last_step BIGINT;

COMMENT ON COLUMN app.user_account.totp_secret IS
  'Geheimnis des zweiten Faktors, verschlüsselt mit SECRETS_KEY (ADR 0616); ohne totp_set_at noch nicht in Kraft.';

COMMIT;
