-- 316_spracheinstellung.sql
-- The language a person chose explicitly (ADR 0589). Until now the choice lived only in the
-- browser (localStorage): another device, a cleared browser or work without a request
-- (notifications, e-mail, push, routines) did not know it.
--
-- One row per person (the username, as everywhere a person is named without an account of their
-- own — sign-in via OIDC/LDAP has no row in `user_account`). `locale` NULL = no explicit choice:
-- then the browser's language applies, and without a request the instance default
-- (`DEFAULT_LOCALE`). Only the format is checked; the set of languages lives in the frontend
-- (ADR 0026, G6).
--
-- The column is called `person` like in the other tables of a person: it belongs to the data that
-- „Meine Daten“ (My data) lists and that is deleted with the person (ADR 0578).

BEGIN;

CREATE TABLE IF NOT EXISTS app.user_preference (
  person     text PRIMARY KEY CHECK (length(person) BETWEEN 1 AND 200),
  locale     text CHECK (locale IS NULL OR locale ~ '^[a-z]{2}$'),
  updated_at timestamptz NOT NULL DEFAULT now()
);

COMMIT;
