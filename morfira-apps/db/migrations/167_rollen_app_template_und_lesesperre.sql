-- 167 — Preparing the separate database roles (ADR 0207).
--
-- (1) `app_template` moves to `app`. Migration 022 created it without a schema, so it ended up in
--     `public` — the only Apps table outside its own schema. With separate roles the runtime role has
--     no permissions there (and should get none). Since this migration the code addresses it as
--     `app.app_template`. On a fresh installation with roles it is already in `app` (search path of
--     the migration role) — then the step does nothing.
-- (2) The reader role for authored SQL (`app_reader`) sees no secrets tables. On a fresh
--     installation scripts/db/init-rollen.sh creates the role BEFORE the migrations; the default
--     privileges would then give it every new table, including these three. Hence the lock here,
--     after creation. Without the role (installation before the split) the step does nothing; the
--     switchover sets it via scripts/db/rollen.sql.

BEGIN;

DO $$
BEGIN
  IF to_regclass('public.app_template') IS NOT NULL AND to_regclass('app.app_template') IS NULL THEN
    ALTER TABLE public.app_template SET SCHEMA app;
  END IF;
END $$;

DO $$
DECLARE t text;
BEGIN
  IF EXISTS (SELECT 1 FROM pg_roles WHERE rolname = 'app_reader') THEN
    FOREACH t IN ARRAY ARRAY['application_secret', 'user_session', 'mcp_client']
    LOOP
      IF to_regclass('app.' || t) IS NOT NULL THEN
        EXECUTE format('REVOKE ALL ON app.%I FROM app_reader', t);
      END IF;
    END LOOP;
  END IF;
END $$;

COMMIT;
