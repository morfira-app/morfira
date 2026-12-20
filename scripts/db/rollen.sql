-- Morfira — separated database roles.
--
-- IDEMPOTENT: creates what is missing, and updates owners, permissions and search paths. The same file
-- runs for a new installation (scripts/db/init-rollen.sh, at the first start of the database),
-- when switching an existing one (scripts/db-rollen-umstellen.sh) and after every restore
-- (scripts/restore.sh) — one truth, three ways. Run as superuser in the target database.
--
-- Passwords are NOT here: they come from the .env and are set separately
-- (scripts/lib/db-rollen.sh), so that this file can be checked without a secret (guard:
-- morfira-core/backend/tests/test_db_rollen_postgres.py — tries the forbidden as every role).
--
-- Roles:
--   app_owner / core_owner   owner of their schema, only for the migrations
--   app_rt / core_rt         runtime of the backends: read and write data, no structure
--   app_reader               authored SQL (data sources, DB console): read only, without secrets
--   morfira_backup           backup: pg_read_all_data, no writing
-- The superuser remains for bootstrap and operations scripts; no service signs in with it any more.

-- Show warnings only: the NOTICEs of the IF-NOT-EXISTS branches are the same on every run.
SET client_min_messages = warning;

-- ── Roles ─────────────────────────────────────────────────────────────────────
DO $$
DECLARE r text;
BEGIN
  FOREACH r IN ARRAY ARRAY['app_owner', 'core_owner', 'app_rt', 'core_rt', 'app_reader', 'morfira_backup']
  LOOP
    IF NOT EXISTS (SELECT 1 FROM pg_roles WHERE rolname = r) THEN
      EXECUTE format('CREATE ROLE %I LOGIN', r);
    END IF;
  END LOOP;
END $$;
GRANT pg_read_all_data TO morfira_backup;
-- The backup reads past row rules (Apps ADR 0625): `pg_dump` stops at the first table with a rule
-- otherwise (`query would be affected by row-level security policy`). Only a superuser can grant it.
ALTER ROLE morfira_backup BYPASSRLS;
-- Roles per app (Apps ADR 0216): app_owner creates the login roles `<schema>__lesen/__schreiben`.
-- CREATEROLE in PostgreSQL 16 reaches only roles created by oneself — no superuser permissions, no
-- predefined roles, no foreign roles (verified, ADR 0216).
ALTER ROLE app_owner CREATEROLE;

-- ── Database ──────────────────────────────────────────────────────────────────
-- CONNECT only for the own roles. TEMP is needed by the migrations (migration 124, spike A2); CREATE on
-- the database is needed by app_owner — `CREATE SCHEMA IF NOT EXISTS` requires it even if the schema
-- already exists (spike A1), and in future it creates the schemas per app.
DO $$
BEGIN
  EXECUTE format('REVOKE ALL ON DATABASE %I FROM PUBLIC', current_database());
  EXECUTE format('GRANT CONNECT ON DATABASE %I TO app_owner, core_owner, app_rt, core_rt, app_reader, morfira_backup', current_database());
  EXECUTE format('GRANT CREATE, TEMPORARY ON DATABASE %I TO app_owner', current_database());
  -- Roles per app (Apps ADR 0216): app_owner creates them and passes CONNECT on to them.
  EXECUTE format('GRANT CONNECT ON DATABASE %I TO app_owner WITH GRANT OPTION', current_database());
  EXECUTE format('GRANT TEMPORARY ON DATABASE %I TO core_owner', current_database());
END $$;
REVOKE CREATE ON SCHEMA public FROM PUBLIC;

-- ── Schemas and extensions ────────────────────────────────────────────────────
CREATE SCHEMA IF NOT EXISTS app AUTHORIZATION app_owner;
CREATE SCHEMA IF NOT EXISTS core AUTHORIZATION core_owner;
ALTER SCHEMA app OWNER TO app_owner;
ALTER SCHEMA core OWNER TO core_owner;
CREATE EXTENSION IF NOT EXISTS pg_trgm SCHEMA public;
CREATE EXTENSION IF NOT EXISTS vector SCHEMA core;

-- Existing-data finding (spike A3): migration 022 created app_template without a schema, i.e. in `public`.
-- Apps migration 167 moves it as well; here, so that the permissions below already cover it.
DO $$
BEGIN
  IF to_regclass('public.app_template') IS NOT NULL AND to_regclass('app.app_template') IS NULL THEN
    ALTER TABLE public.app_template SET SCHEMA app;
  END IF;
END $$;

-- ── Owner per object ──────────────────────────────────────────────────────────
-- REASSIGN OWNED cannot separate by schema (it transfers EVERYTHING of a role, spike V2) — hence per
-- object. Column-owned sequences follow their table, extension objects (vector) stay with the
-- superuser.
DO $$
DECLARE r record; owner text; app_schemata text[] := ARRAY[]::text[];
BEGIN
  -- Schemas per app (Apps ADR 0210) — their objects belong, like `app`, to app_owner.
  IF EXISTS (SELECT 1 FROM information_schema.columns
              WHERE table_schema = 'app' AND table_name = 'application' AND column_name = 'db_schema') THEN
    EXECUTE 'SELECT coalesce(array_agg(db_schema), ARRAY[]::text[]) FROM app.application WHERE db_schema IS NOT NULL'
      INTO app_schemata;
  END IF;
  FOR r IN
    SELECT n.nspname, c.relname, c.relkind
      FROM pg_class c JOIN pg_namespace n ON n.oid = c.relnamespace
     WHERE (n.nspname IN ('app', 'core') OR n.nspname = ANY (app_schemata))
       AND c.relkind IN ('r', 'p', 'v', 'm', 'S', 'f')
       AND NOT EXISTS (SELECT 1 FROM pg_depend d WHERE d.objid = c.oid AND d.deptype = 'e')
       AND NOT (c.relkind = 'S' AND EXISTS (
             SELECT 1 FROM pg_depend d WHERE d.objid = c.oid AND d.deptype IN ('a', 'i')))
  LOOP
    owner := CASE r.nspname WHEN 'core' THEN 'core_owner' ELSE 'app_owner' END;
    EXECUTE format('ALTER %s %I.%I OWNER TO %I',
      CASE r.relkind WHEN 'v' THEN 'VIEW' WHEN 'm' THEN 'MATERIALIZED VIEW' WHEN 'S' THEN 'SEQUENCE'
                     WHEN 'f' THEN 'FOREIGN TABLE' ELSE 'TABLE' END,
      r.nspname, r.relname, owner);
  END LOOP;
  FOR r IN
    SELECT n.nspname, p.oid::regprocedure AS sig, p.prokind
      FROM pg_proc p JOIN pg_namespace n ON n.oid = p.pronamespace
     WHERE n.nspname IN ('app', 'core')
       AND NOT EXISTS (SELECT 1 FROM pg_depend d WHERE d.objid = p.oid AND d.deptype = 'e')
  LOOP
    owner := CASE r.nspname WHEN 'core' THEN 'core_owner' ELSE 'app_owner' END;
    EXECUTE format('ALTER %s %s OWNER TO %I',
      CASE r.prokind WHEN 'p' THEN 'PROCEDURE' ELSE 'FUNCTION' END, r.sig, owner);
  END LOOP;
  FOR r IN
    SELECT n.nspname, t.typname
      FROM pg_type t JOIN pg_namespace n ON n.oid = t.typnamespace
     WHERE n.nspname IN ('app', 'core') AND t.typtype IN ('e', 'd', 'c')
       AND (t.typtype <> 'c' OR (SELECT relkind FROM pg_class WHERE oid = t.typrelid) = 'c')
       AND NOT EXISTS (SELECT 1 FROM pg_depend d WHERE d.objid = t.oid AND d.deptype = 'e')
  LOOP
    owner := CASE r.nspname WHEN 'core' THEN 'core_owner' ELSE 'app_owner' END;
    EXECUTE format('ALTER TYPE %I.%I OWNER TO %I', r.nspname, r.typname, owner);
  END LOOP;
END $$;

-- ── Permissions: runtime ──────────────────────────────────────────────────────
GRANT USAGE ON SCHEMA app TO app_rt, app_reader;
GRANT USAGE ON SCHEMA core TO core_rt;
GRANT SELECT, INSERT, UPDATE, DELETE ON ALL TABLES IN SCHEMA app TO app_rt;
GRANT USAGE, SELECT, UPDATE ON ALL SEQUENCES IN SCHEMA app TO app_rt;
GRANT EXECUTE ON ALL FUNCTIONS IN SCHEMA app TO app_rt;
GRANT SELECT, INSERT, UPDATE, DELETE ON ALL TABLES IN SCHEMA core TO core_rt;
GRANT USAGE, SELECT, UPDATE ON ALL SEQUENCES IN SCHEMA core TO core_rt;
GRANT EXECUTE ON ALL FUNCTIONS IN SCHEMA core TO core_rt;
GRANT SELECT ON ALL TABLES IN SCHEMA app TO app_reader;

-- What a migration creates in future gets the same permissions (otherwise every new table would break the
-- runtime until someone runs this script again).
ALTER DEFAULT PRIVILEGES FOR ROLE app_owner IN SCHEMA app
  GRANT SELECT, INSERT, UPDATE, DELETE ON TABLES TO app_rt;
ALTER DEFAULT PRIVILEGES FOR ROLE app_owner IN SCHEMA app
  GRANT USAGE, SELECT, UPDATE ON SEQUENCES TO app_rt;
ALTER DEFAULT PRIVILEGES FOR ROLE app_owner IN SCHEMA app GRANT EXECUTE ON FUNCTIONS TO app_rt;
ALTER DEFAULT PRIVILEGES FOR ROLE app_owner IN SCHEMA app GRANT SELECT ON TABLES TO app_reader;
ALTER DEFAULT PRIVILEGES FOR ROLE core_owner IN SCHEMA core
  GRANT SELECT, INSERT, UPDATE, DELETE ON TABLES TO core_rt;
ALTER DEFAULT PRIVILEGES FOR ROLE core_owner IN SCHEMA core
  GRANT USAGE, SELECT, UPDATE ON SEQUENCES TO core_rt;
ALTER DEFAULT PRIVILEGES FOR ROLE core_owner IN SCHEMA core GRANT EXECUTE ON FUNCTIONS TO core_rt;

-- ── Secrets stay hidden from the reader (spike A6) ────────────────────────────
-- Authored SQL (data sources, DB console) reads as app_reader. Ciphertexts, sessions,
-- token and password hashes are needed by no query — the platform reads them as app_rt.
DO $$
DECLARE t text;
BEGIN
  -- Query trigger (Apps ADR 0445): register of foreign identifiers, text of the remote system (admins only),
  -- elements untruncated (`workflow_run_start`). Log of the connector calls (Apps ADR 0446): who
  -- did what when via which connector, also which agent for which person — oversight.
  -- Events of Core (Apps ADR 0465): who requests which approval, which source fails.
  FOREACH t IN ARRAY ARRAY['application_secret', 'user_session', 'mcp_client', 'user_account',
                           'device_person', 'application_http_connector_oauth',
                           'application_http_connector_oauth_state',
                           'application_http_connector_oauth_rueckruf',
                           'workflow_abfrage_stand', 'workflow_abfrage_protokoll',
                           'workflow_run_start', 'connector_aufruf', 'core_ereignis']
  LOOP
    IF to_regclass('app.' || t) IS NOT NULL THEN
      EXECUTE format('REVOKE ALL ON app.%I FROM app_reader', t);
    END IF;
  END LOOP;
END $$;

-- ── History and audit log append-only (Apps ADR 0320, migration 211) ────────────
-- The blanket permission above would cover them too. The runtime appends; deleting happens only via the
-- functions of the deletion concept, which leave protected data standing (app.history_purge_*,
-- app.audit_log_purge_before). Before migration 211 the tables already exist — the block takes effect immediately.
DO $$
DECLARE t text;
BEGIN
  FOREACH t IN ARRAY ARRAY['application_record_history', 'audit_log'] LOOP
    IF to_regclass('app.' || t) IS NOT NULL THEN
      EXECUTE format('REVOKE UPDATE, DELETE, TRUNCATE ON app.%I FROM app_rt', t);
    END IF;
  END LOOP;
END $$;

-- ── Demo records only via their functions (Apps ADR 0394, migration 235) ───────
-- The register exempts rows from locking (Festschreiben). If the runtime wrote it itself, a
-- real invoice could be declared a demo — marking happens only via app.demo_markieren (rows of its own
-- transaction), removal via app.demo_entfernen. The blanket permission above would cover them too.
DO $$
BEGIN
  IF to_regclass('app.demo_record') IS NOT NULL THEN
    REVOKE INSERT, UPDATE, DELETE, TRUNCATE ON app.demo_record FROM app_rt;
  END IF;
END $$;

-- ── Schemas per app (Apps ADR 0210) ───────────────────────────────────────────
-- Every app has its schema (`application.db_schema`); there phase 3 creates its tables. Owner
-- is app_owner, runtime and reader get the same permissions as in the schema `app` — the boundary
-- per app will be drawn later by roles of their own. At the initial
-- initialization app.application does not exist yet; then the block does nothing.
DO $$
DECLARE r record;
BEGIN
  IF to_regclass('app.application') IS NULL OR NOT EXISTS (
       SELECT 1 FROM information_schema.columns
        WHERE table_schema = 'app' AND table_name = 'application' AND column_name = 'db_schema') THEN
    RETURN;
  END IF;
  FOR r IN EXECUTE 'SELECT db_schema FROM app.application WHERE db_schema IS NOT NULL' LOOP
    EXECUTE format('CREATE SCHEMA IF NOT EXISTS %I', r.db_schema);
    EXECUTE format('ALTER SCHEMA %I OWNER TO app_owner', r.db_schema);
    EXECUTE format('GRANT USAGE ON SCHEMA %I TO app_rt, app_reader', r.db_schema);
    EXECUTE format('GRANT SELECT, INSERT, UPDATE, DELETE ON ALL TABLES IN SCHEMA %I TO app_rt', r.db_schema);
    EXECUTE format('GRANT USAGE, SELECT, UPDATE ON ALL SEQUENCES IN SCHEMA %I TO app_rt', r.db_schema);
    EXECUTE format('GRANT SELECT ON ALL TABLES IN SCHEMA %I TO app_reader', r.db_schema);
    EXECUTE format('ALTER DEFAULT PRIVILEGES FOR ROLE app_owner IN SCHEMA %I GRANT SELECT, INSERT, UPDATE, DELETE ON TABLES TO app_rt', r.db_schema);
    EXECUTE format('ALTER DEFAULT PRIVILEGES FOR ROLE app_owner IN SCHEMA %I GRANT USAGE, SELECT, UPDATE ON SEQUENCES TO app_rt', r.db_schema);
    EXECUTE format('ALTER DEFAULT PRIVILEGES FOR ROLE app_owner IN SCHEMA %I GRANT SELECT ON TABLES TO app_reader', r.db_schema);
  END LOOP;
END $$;

-- ── Role functions only for the owner role (Apps ADR 0216, migration 172) ───────
-- The blanket EXECUTE above would cover them too; runtime and reader must be able to neither create roles nor
-- set grants (it would fail anyway for lack of permissions — but not by chance).
DO $$
DECLARE f text;
BEGIN
  FOREACH f IN ARRAY ARRAY['app.app_schema_pruefen(text)', 'app.app_schema_rechte_geben(text,text,text)',
                           'app.app_schema_rechte_nehmen(text,text)', 'app.app_rollen_anlegen(text,text,text)',
                           'app.app_freigabe_anwenden(text,text,text)', 'app.app_rollen_entfernen(text)',
                           'app.aufbewahrung_aufheben(int,text,text,text)'] LOOP
    IF to_regprocedure(f) IS NOT NULL THEN
      EXECUTE format('REVOKE ALL ON FUNCTION %s FROM PUBLIC, app_rt, app_reader', f);
    END IF;
  END LOOP;
END $$;

-- ── Search paths ──────────────────────────────────────────────────────────────
-- Unqualified names in the existing data (old migrations, parts of the code) point to the own
-- schema; `public` stays for the functions of pg_trgm.
DO $$
BEGIN
  EXECUTE format('ALTER ROLE app_owner IN DATABASE %I SET search_path = app, public', current_database());
  EXECUTE format('ALTER ROLE app_rt IN DATABASE %I SET search_path = app, public', current_database());
  EXECUTE format('ALTER ROLE app_reader IN DATABASE %I SET search_path = app, public', current_database());
  EXECUTE format('ALTER ROLE core_owner IN DATABASE %I SET search_path = core, public', current_database());
  EXECUTE format('ALTER ROLE core_rt IN DATABASE %I SET search_path = core, public', current_database());
END $$;

-- >>> ueberwachung
-- ── Monitoring (Apps ADR 0239) ─────────────────────────────────────────────────────────────────
-- Running queries, locks and connections are seen only by whoever has `pg_read_all_stats` — the runtime
-- does NOT get that (it would otherwise see every query text). Instead, a role without
-- login owns these functions in the own schema `monitor`; only `app_rt` may call them (the
-- admin routes). The query text is output without values (strings, dollar quoting, numbers,
-- comments), with password words not at all, and only from this database. Canceling works only for
-- queries of the platform roles — never for the superuser, the backup or the migrations.
-- A section of its own, so that `scripts/db-ueberwachung.sh` can apply it alone on an existing
-- instance (one source).
DO $$ BEGIN
  IF NOT EXISTS (SELECT 1 FROM pg_roles WHERE rolname = 'morfira_monitor') THEN
    CREATE ROLE morfira_monitor NOLOGIN;
  END IF;
END $$;
GRANT pg_read_all_stats, pg_signal_backend TO morfira_monitor;
CREATE SCHEMA IF NOT EXISTS monitor AUTHORIZATION morfira_monitor;
ALTER SCHEMA monitor OWNER TO morfira_monitor;
REVOKE ALL ON SCHEMA monitor FROM PUBLIC;
GRANT USAGE ON SCHEMA monitor TO app_rt;

CREATE OR REPLACE FUNCTION monitor.abfrage_ohne_werte(q text) RETURNS text
LANGUAGE sql IMMUTABLE SET search_path = pg_catalog AS $f$
  SELECT CASE
    WHEN q IS NULL THEN NULL
    WHEN q ~* '(password|passwort|secret|token|api[_-]?key)' THEN '[verborgen]'
    ELSE left(
      regexp_replace(
        regexp_replace(
          regexp_replace(
            regexp_replace(q, '/\*.*?\*/|--[^\n]*', ' ', 'g'),
            '\$([A-Za-z_]*)\$.*?\$\1\$', '$$…$$', 'g'),
          '''(?:[^'']|'''')*''', '''…''', 'g'),
        '(?<![A-Za-z0-9_$])[0-9]+(\.[0-9]+)?', '?', 'g'),
      300)
  END
$f$;

CREATE OR REPLACE FUNCTION monitor.ist_plattform_rolle(r text) RETURNS boolean
LANGUAGE sql IMMUTABLE SET search_path = pg_catalog AS $f$
  SELECT r IN ('app_rt', 'app_reader', 'core_rt') OR r ~ '^[a-z][a-z0-9_]*__(lesen|schreiben)$'
$f$;

CREATE OR REPLACE FUNCTION monitor.aktivitaet()
RETURNS TABLE (pid int, rolle text, zustand text, seit timestamptz, wartet_auf text, abfrage text,
               abbrechbar boolean)
LANGUAGE sql STABLE SECURITY DEFINER SET search_path = pg_catalog AS $f$
  SELECT a.pid, a.usename::text, a.state, coalesce(a.query_start, a.backend_start),
         nullif(concat_ws(':', a.wait_event_type, a.wait_event), ''),
         monitor.abfrage_ohne_werte(a.query), monitor.ist_plattform_rolle(a.usename::text)
    FROM pg_stat_activity a
   WHERE a.datname = current_database() AND a.backend_type = 'client backend'
     AND a.pid <> pg_backend_pid()
   ORDER BY a.query_start NULLS LAST
$f$;

CREATE OR REPLACE FUNCTION monitor.sperren()
RETURNS TABLE (pid int, rolle text, abfrage text, seit timestamptz, tabelle text,
               blockiert_von int, blockiert_rolle text, blockiert_abfrage text)
LANGUAGE sql STABLE SECURITY DEFINER SET search_path = pg_catalog AS $f$
  SELECT w.pid, w.usename::text, monitor.abfrage_ohne_werte(w.query), w.query_start,
         (SELECT l.relation::regclass::text FROM pg_locks l
           WHERE l.pid = w.pid AND NOT l.granted AND l.relation IS NOT NULL LIMIT 1),
         b.pid, b.usename::text, monitor.abfrage_ohne_werte(b.query)
    FROM pg_stat_activity w
   CROSS JOIN LATERAL unnest(pg_blocking_pids(w.pid)) AS bp(pid)
    JOIN pg_stat_activity b ON b.pid = bp.pid
   WHERE w.datname = current_database()
   ORDER BY w.query_start
$f$;

CREATE OR REPLACE FUNCTION monitor.verbindungen()
RETURNS TABLE (rolle text, anzahl int, aktiv int)
LANGUAGE sql STABLE SECURITY DEFINER SET search_path = pg_catalog AS $f$
  SELECT a.usename::text, count(*)::int, count(*) FILTER (WHERE a.state = 'active')::int
    FROM pg_stat_activity a
   WHERE a.datname = current_database() AND a.backend_type = 'client backend'
   GROUP BY a.usename
   ORDER BY 2 DESC
$f$;

CREATE OR REPLACE FUNCTION monitor.abbrechen(ziel int) RETURNS boolean
LANGUAGE plpgsql SECURITY DEFINER SET search_path = pg_catalog AS $f$
DECLARE r text;
BEGIN
  SELECT a.usename INTO r FROM pg_stat_activity a
   WHERE a.pid = ziel AND a.datname = current_database() AND a.backend_type = 'client backend';
  IF r IS NULL OR NOT monitor.ist_plattform_rolle(r) THEN RETURN false; END IF;
  RETURN pg_cancel_backend(ziel);
END $f$;

ALTER FUNCTION monitor.abfrage_ohne_werte(text) OWNER TO morfira_monitor;
ALTER FUNCTION monitor.ist_plattform_rolle(text) OWNER TO morfira_monitor;
ALTER FUNCTION monitor.aktivitaet() OWNER TO morfira_monitor;
ALTER FUNCTION monitor.sperren() OWNER TO morfira_monitor;
ALTER FUNCTION monitor.verbindungen() OWNER TO morfira_monitor;
ALTER FUNCTION monitor.abbrechen(int) OWNER TO morfira_monitor;
REVOKE ALL ON ALL FUNCTIONS IN SCHEMA monitor FROM PUBLIC;
GRANT EXECUTE ON FUNCTION monitor.aktivitaet(), monitor.sperren(), monitor.verbindungen(),
  monitor.abbrechen(int) TO app_rt;
-- <<< ueberwachung
