-- 172 — Roles per app and grants for foreign schemas (ADR 0216/0217).
--
-- Every app gets two login roles: `<db_schema>__lesen` (authored SQL that reads) and
-- `<db_schema>__schreiben` (action steps `query`/`write`). Neither is a member of another role;
-- authored SQL can therefore move the boundary neither via `SET ROLE` nor via `set_config('role', …)`
-- (Spike-DB-Rollen: one shared login role with `SET LOCAL ROLE` could be bypassed).
--
-- The roles are created by the owner role `app_owner` — with `CREATEROLE`, which in PostgreSQL 16 only
-- has control over the roles it created itself: no superuser rights, no predefined roles
-- (`pg_read_server_files` …), no foreign roles (verified, spike in ADR 0216). The passwords
-- come derived from the backend (`HMAC(APP_DB_ROLE_SECRET, role)`), never from the database.
--
-- The logic lives here as functions — one source for the backend (`services/app-schema.ts`, bound
-- parameters), the guard (`autarki-core/backend/tests/test_db_rollen_postgres.py`) and the switchover.

BEGIN;

-- Grants as data (decision E3): app A may read or write schema B.
CREATE TABLE IF NOT EXISTS app.application_schema_grant (
  id          SERIAL PRIMARY KEY,
  app_id      INT NOT NULL REFERENCES app.application(id) ON DELETE CASCADE,
  ziel_schema TEXT NOT NULL,
  recht       TEXT NOT NULL CHECK (recht IN ('lesen', 'schreiben')),
  erteilt_von TEXT,
  erteilt_am  TIMESTAMPTZ NOT NULL DEFAULT now(),
  UNIQUE (app_id, ziel_schema)
);

-- A name qualifies as an app schema if it follows the rule from ADR 0210 and belongs to an app.
CREATE OR REPLACE FUNCTION app.app_schema_pruefen(p_schema text) RETURNS void
LANGUAGE plpgsql AS $$
BEGIN
  IF p_schema IS NULL OR p_schema !~ '^[a-z][a-z0-9_]{0,47}$'
     OR p_schema IN ('app', 'core', 'public', 'information_schema') OR p_schema LIKE 'pg\_%' THEN
    RAISE EXCEPTION 'Ungültiges App-Schema: %', p_schema USING ERRCODE = '22023';
  END IF;
  IF NOT EXISTS (SELECT 1 FROM app.application WHERE db_schema = p_schema) THEN
    RAISE EXCEPTION 'Kein App-Schema: %', p_schema USING ERRCODE = '22023';
  END IF;
END $$;

-- Give a role permissions on a schema ('lesen' = SELECT, 'schreiben' = SELECT + DML) — also for
-- tables that app_owner creates there later (default privileges).
CREATE OR REPLACE FUNCTION app.app_schema_rechte_geben(p_rolle text, p_schema text, p_recht text) RETURNS void
LANGUAGE plpgsql AS $$
BEGIN
  EXECUTE format('GRANT USAGE ON SCHEMA %I TO %I', p_schema, p_rolle);
  EXECUTE format('GRANT SELECT ON ALL TABLES IN SCHEMA %I TO %I', p_schema, p_rolle);
  EXECUTE format('ALTER DEFAULT PRIVILEGES FOR ROLE app_owner IN SCHEMA %I GRANT SELECT ON TABLES TO %I', p_schema, p_rolle);
  IF p_recht = 'schreiben' THEN
    EXECUTE format('GRANT INSERT, UPDATE, DELETE ON ALL TABLES IN SCHEMA %I TO %I', p_schema, p_rolle);
    EXECUTE format('GRANT USAGE, SELECT, UPDATE ON ALL SEQUENCES IN SCHEMA %I TO %I', p_schema, p_rolle);
    EXECUTE format('ALTER DEFAULT PRIVILEGES FOR ROLE app_owner IN SCHEMA %I GRANT INSERT, UPDATE, DELETE ON TABLES TO %I', p_schema, p_rolle);
    EXECUTE format('ALTER DEFAULT PRIVILEGES FOR ROLE app_owner IN SCHEMA %I GRANT USAGE, SELECT, UPDATE ON SEQUENCES TO %I', p_schema, p_rolle);
  END IF;
END $$;

-- Take all permissions of a role on a schema away (counterpart).
CREATE OR REPLACE FUNCTION app.app_schema_rechte_nehmen(p_rolle text, p_schema text) RETURNS void
LANGUAGE plpgsql AS $$
BEGIN
  EXECUTE format('REVOKE ALL ON ALL TABLES IN SCHEMA %I FROM %I', p_schema, p_rolle);
  EXECUTE format('REVOKE ALL ON ALL SEQUENCES IN SCHEMA %I FROM %I', p_schema, p_rolle);
  EXECUTE format('ALTER DEFAULT PRIVILEGES FOR ROLE app_owner IN SCHEMA %I REVOKE ALL ON TABLES FROM %I', p_schema, p_rolle);
  EXECUTE format('ALTER DEFAULT PRIVILEGES FOR ROLE app_owner IN SCHEMA %I REVOKE ALL ON SEQUENCES FROM %I', p_schema, p_rolle);
  EXECUTE format('REVOKE USAGE ON SCHEMA %I FROM %I', p_schema, p_rolle);
END $$;

-- Create the two roles of an app (or bring them up to date) — idempotent. Permissions: its own schema,
-- plus the grants from app.application_schema_grant. Search path: own schema first.
CREATE OR REPLACE FUNCTION app.app_rollen_anlegen(p_schema text, p_pw_lesen text, p_pw_schreiben text) RETURNS void
LANGUAGE plpgsql AS $$
DECLARE
  lesen text := p_schema || '__lesen';
  schreiben text := p_schema || '__schreiben';
  g record;
BEGIN
  PERFORM app.app_schema_pruefen(p_schema);
  IF coalesce(p_pw_lesen, '') = '' OR coalesce(p_pw_schreiben, '') = '' THEN
    RAISE EXCEPTION 'Passwörter für die Rollen von % fehlen', p_schema USING ERRCODE = '22023';
  END IF;
  -- Without attributes: the defaults (no superuser, no CREATEROLE, no BYPASSRLS …) are the goal,
  -- and a CREATEROLE role may not even name them explicitly in PG16.
  IF NOT EXISTS (SELECT 1 FROM pg_roles WHERE rolname = lesen) THEN
    EXECUTE format('CREATE ROLE %I LOGIN NOINHERIT', lesen);
  END IF;
  IF NOT EXISTS (SELECT 1 FROM pg_roles WHERE rolname = schreiben) THEN
    EXECUTE format('CREATE ROLE %I LOGIN NOINHERIT', schreiben);
  END IF;
  EXECUTE format('ALTER ROLE %I PASSWORD %L', lesen, p_pw_lesen);
  EXECUTE format('ALTER ROLE %I PASSWORD %L', schreiben, p_pw_schreiben);
  EXECUTE format('GRANT CONNECT ON DATABASE %I TO %I, %I', current_database(), lesen, schreiben);
  EXECUTE format('ALTER ROLE %I IN DATABASE %I SET search_path = %I, public', lesen, current_database(), p_schema);
  EXECUTE format('ALTER ROLE %I IN DATABASE %I SET search_path = %I, public', schreiben, current_database(), p_schema);
  PERFORM app.app_schema_rechte_geben(lesen, p_schema, 'lesen');
  PERFORM app.app_schema_rechte_geben(schreiben, p_schema, 'schreiben');
  FOR g IN SELECT s.ziel_schema, s.recht
             FROM app.application_schema_grant s JOIN app.application a ON a.id = s.app_id
            WHERE a.db_schema = p_schema AND EXISTS (SELECT 1 FROM pg_namespace WHERE nspname = s.ziel_schema)
  LOOP
    PERFORM app.app_schema_rechte_geben(lesen, g.ziel_schema, 'lesen');
    PERFORM app.app_schema_rechte_geben(schreiben, g.ziel_schema, g.recht);
  END LOOP;
END $$;

-- Translate a grant into permissions or take it back (after writing/deleting the row).
CREATE OR REPLACE FUNCTION app.app_freigabe_anwenden(p_schema text, p_ziel text, p_recht text) RETURNS void
LANGUAGE plpgsql AS $$
BEGIN
  PERFORM app.app_schema_pruefen(p_schema);
  PERFORM app.app_schema_pruefen(p_ziel);
  IF p_schema = p_ziel THEN RAISE EXCEPTION 'Eine App braucht keine Freigabe für ihr eigenes Schema'; END IF;
  -- First take everything, then give the chosen permission — so “schreiben” (write) also becomes “lesen” (read) again.
  PERFORM app.app_schema_rechte_nehmen(p_schema || '__lesen', p_ziel);
  PERFORM app.app_schema_rechte_nehmen(p_schema || '__schreiben', p_ziel);
  IF p_recht IS NOT NULL THEN
    PERFORM app.app_schema_rechte_geben(p_schema || '__lesen', p_ziel, 'lesen');
    PERFORM app.app_schema_rechte_geben(p_schema || '__schreiben', p_ziel, p_recht);
  END IF;
END $$;

-- Remove the roles of an app (app deleted). DROP OWNED takes all permissions in this database.
CREATE OR REPLACE FUNCTION app.app_rollen_entfernen(p_schema text) RETURNS void
LANGUAGE plpgsql AS $$
DECLARE r text;
BEGIN
  IF p_schema IS NULL OR p_schema !~ '^[a-z][a-z0-9_]{0,47}$' THEN
    RAISE EXCEPTION 'Ungültiges App-Schema: %', p_schema USING ERRCODE = '22023';
  END IF;
  FOREACH r IN ARRAY ARRAY[p_schema || '__lesen', p_schema || '__schreiben'] LOOP
    IF EXISTS (SELECT 1 FROM pg_roles WHERE rolname = r) THEN
      -- DROP OWNED requires the permissions of the role: the creating role has ADMIN on it and briefly
      -- gives itself the membership (harmless — it is the more powerful one anyway).
      EXECUTE format('GRANT %I TO %I', r, current_user);
      EXECUTE format('DROP OWNED BY %I', r);
      EXECUTE format('DROP ROLE %I', r);
    END IF;
  END LOOP;
END $$;

-- Only the owner role (or whoever migrates) calls the functions; nobody else.
REVOKE ALL ON FUNCTION app.app_schema_pruefen(text) FROM PUBLIC;
REVOKE ALL ON FUNCTION app.app_schema_rechte_geben(text, text, text) FROM PUBLIC;
REVOKE ALL ON FUNCTION app.app_schema_rechte_nehmen(text, text) FROM PUBLIC;
REVOKE ALL ON FUNCTION app.app_rollen_anlegen(text, text, text) FROM PUBLIC;
REVOKE ALL ON FUNCTION app.app_freigabe_anwenden(text, text, text) FROM PUBLIC;
REVOKE ALL ON FUNCTION app.app_rollen_entfernen(text) FROM PUBLIC;
-- The default privileges from rollen.sql give app_rt EXECUTE on new functions in `app` — these here
-- not (they would fail without CREATEROLE anyway, but a boundary does not rely on chance).
DO $$
DECLARE r text; f text;
BEGIN
  FOREACH r IN ARRAY ARRAY['app_rt', 'app_reader'] LOOP
    IF EXISTS (SELECT 1 FROM pg_roles WHERE rolname = r) THEN
      FOREACH f IN ARRAY ARRAY['app.app_schema_pruefen(text)', 'app.app_schema_rechte_geben(text, text, text)',
                               'app.app_schema_rechte_nehmen(text, text)', 'app.app_rollen_anlegen(text, text, text)',
                               'app.app_freigabe_anwenden(text, text, text)', 'app.app_rollen_entfernen(text)'] LOOP
        EXECUTE format('REVOKE ALL ON FUNCTION %s FROM %I', f, r);
      END LOOP;
    END IF;
  END LOOP;
END $$;

COMMIT;
