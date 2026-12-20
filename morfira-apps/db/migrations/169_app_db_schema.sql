-- 169 — One database schema per app (ADR 0210).
--
-- `application.db_schema` holds the name of the schema in which the app's tables will live from now
-- on (phase 3: collection = table). Existing apps get it derived from the shortcut — the same rule as
-- `deriveDbSchemaName` in @autarki/zod-schemas: lowercase letters/digits/`_`, starting with a
-- letter (otherwise `a_`, likewise before `pg_`), at most 48 characters, reserved names get `_app`,
-- on collision `_2`, `_3` … This migration also creates the schemas themselves right away (the owner
-- is whoever migrates — with separate roles `app_owner`); at startup the backend creates any
-- missing ones.

BEGIN;

ALTER TABLE app.application ADD COLUMN IF NOT EXISTS db_schema TEXT;

DO $$
DECLARE
  r record;
  base text;
  kandidat text;
  n int;
BEGIN
  FOR r IN SELECT id, slug FROM app.application WHERE db_schema IS NULL ORDER BY id LOOP
    base := regexp_replace(lower(r.slug), '[^a-z0-9_]+', '_', 'g');
    base := regexp_replace(base, '_+', '_', 'g');
    base := regexp_replace(base, '^_+|_+$', '', 'g');
    IF base = '' THEN base := 'app_daten'; END IF;
    IF base !~ '^[a-z]' OR base LIKE 'pg\_%' THEN base := 'a_' || base; END IF;
    base := regexp_replace(left(base, 48), '_+$', '');
    IF base IN ('app', 'core', 'public', 'information_schema') THEN
      base := base || '_app';
    END IF;
    kandidat := base;
    n := 2;
    WHILE EXISTS (SELECT 1 FROM pg_namespace WHERE nspname = kandidat)
       OR EXISTS (SELECT 1 FROM app.application WHERE db_schema = kandidat) LOOP
      kandidat := left(base, 48 - length('_' || n)) || '_' || n;
      n := n + 1;
    END LOOP;
    UPDATE app.application SET db_schema = kandidat WHERE id = r.id;
  END LOOP;
END $$;

ALTER TABLE app.application ALTER COLUMN db_schema SET NOT NULL;
CREATE UNIQUE INDEX IF NOT EXISTS application_db_schema_key ON app.application (db_schema);

-- Create schemas; with separate roles also the permissions (like scripts/db/rollen.sql for `app`).
DO $$
DECLARE
  r record;
  rollen boolean := (SELECT count(*) = 3 FROM pg_roles WHERE rolname IN ('app_owner', 'app_rt', 'app_reader'));
BEGIN
  FOR r IN SELECT db_schema FROM app.application LOOP
    EXECUTE format('CREATE SCHEMA IF NOT EXISTS %I', r.db_schema);
    IF rollen THEN
      EXECUTE format('ALTER SCHEMA %I OWNER TO app_owner', r.db_schema);
      EXECUTE format('GRANT USAGE ON SCHEMA %I TO app_rt, app_reader', r.db_schema);
      EXECUTE format('ALTER DEFAULT PRIVILEGES FOR ROLE app_owner IN SCHEMA %I GRANT SELECT, INSERT, UPDATE, DELETE ON TABLES TO app_rt', r.db_schema);
      EXECUTE format('ALTER DEFAULT PRIVILEGES FOR ROLE app_owner IN SCHEMA %I GRANT USAGE, SELECT, UPDATE ON SEQUENCES TO app_rt', r.db_schema);
      EXECUTE format('ALTER DEFAULT PRIVILEGES FOR ROLE app_owner IN SCHEMA %I GRANT SELECT ON TABLES TO app_reader', r.db_schema);
    END IF;
  END LOOP;
END $$;

COMMIT;
