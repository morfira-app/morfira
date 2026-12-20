-- 199 — Local user accounts (ADR 0280).
--
-- Until here there was no user table: the dev login accepted any name with a shared
-- password, production required OIDC/LDAP. A business without a directory service thus had
-- no permitted way to sign in.
--
-- The login name is the key (`application_user_role.username` hangs on it) and unique
-- regardless of case. The password exists only as an Argon2id PHC string
-- (`$argon2id$v=19$m=…,t=…,p=…$salt$hash`), which carries method and parameters itself.
--
-- Secrets table: the reader role for authored SQL (`app_reader`) does not see it — pattern of
-- migration 167, the same list is in scripts/db/rollen.sql.

BEGIN;

CREATE TABLE IF NOT EXISTS app.user_account (
  id                   SERIAL PRIMARY KEY,
  login                TEXT NOT NULL,
  display_name         TEXT,
  password_hash        TEXT NOT NULL,
  is_admin             BOOLEAN NOT NULL DEFAULT false,
  is_super_admin       BOOLEAN NOT NULL DEFAULT false,
  locked               BOOLEAN NOT NULL DEFAULT false,
  must_change_password BOOLEAN NOT NULL DEFAULT true,
  failed_logins        INTEGER NOT NULL DEFAULT 0,
  last_failed_at       TIMESTAMPTZ,
  last_login_at        TIMESTAMPTZ,
  password_changed_at  TIMESTAMPTZ,
  created_by           TEXT,
  created_at           TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  updated_at           TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  CONSTRAINT user_account_login_form CHECK (char_length(login) BETWEEN 2 AND 64),
  CONSTRAINT user_account_super_ist_admin CHECK (NOT is_super_admin OR is_admin)
);

CREATE UNIQUE INDEX IF NOT EXISTS user_account_login_key ON app.user_account (lower(login));

DO $$
BEGIN
  IF EXISTS (SELECT 1 FROM pg_roles WHERE rolname = 'app_reader') THEN
    REVOKE ALL ON app.user_account FROM app_reader;
  END IF;
END $$;

COMMIT;
