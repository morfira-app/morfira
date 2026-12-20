-- 309_vorschau_wirkung.sql
-- Reading the effect of a test run with effect — also from the authored SQL's own connection
-- (ADR 0566).
--
-- Authored SQL runs as the app's write role (`<schema>__schreiben`, ADR 0216/0218) in its own
-- connection. Its not yet committed changes are seen only by this connection, the history for them is
-- written by the trigger `morfira_protokoll` into `app.application_record_history` — and on the schema
-- `app` the role deliberately has no permission. Instead of giving it permissions there (that would open every function
-- in the schema `app`), every app schema gets a function `morfira_wirkung()`:
--
--   * SECURITY DEFINER (owner `app_owner`), fixed search path;
--   * returns only history rows of **this** app from the **running** transaction (`changed_at =
--     now()` is its start) — never foreign rows, never committed rows of other runs;
--   * executable only by the app's write role (PUBLIC revoked).
--
-- Created here for existing app schemas and when the roles are created (`ensureAppRoles`).

BEGIN;

CREATE OR REPLACE FUNCTION app.vorschau_wirkung_einrichten(p_schema text) RETURNS void
  LANGUAGE plpgsql
  SET search_path = pg_catalog, public
AS $$
DECLARE
  v_app integer;
BEGIN
  SELECT id INTO v_app FROM app.application WHERE db_schema = p_schema;
  IF v_app IS NULL OR NOT EXISTS (SELECT 1 FROM pg_namespace WHERE nspname = p_schema) THEN
    RETURN;
  END IF;
  EXECUTE format(
    'CREATE OR REPLACE FUNCTION %I.morfira_wirkung() RETURNS SETOF jsonb
       LANGUAGE sql STABLE SECURITY DEFINER SET search_path = pg_catalog, public
     AS $f$ SELECT to_jsonb(h) FROM app.application_record_history h
            WHERE h.app_id = %s AND h.changed_at = now() ORDER BY h.id $f$',
    p_schema, v_app);
  EXECUTE format('REVOKE ALL ON FUNCTION %I.morfira_wirkung() FROM PUBLIC', p_schema);
  IF EXISTS (SELECT 1 FROM pg_roles WHERE rolname = p_schema || '__schreiben') THEN
    EXECUTE format('GRANT EXECUTE ON FUNCTION %I.morfira_wirkung() TO %I',
                   p_schema, p_schema || '__schreiben');
  END IF;
END $$;

REVOKE ALL ON FUNCTION app.vorschau_wirkung_einrichten(text) FROM PUBLIC;

DO $$
DECLARE
  r record;
BEGIN
  FOR r IN SELECT db_schema FROM app.application
            WHERE db_schema IS NOT NULL
              AND EXISTS (SELECT 1 FROM pg_namespace WHERE nspname = db_schema)
  LOOP
    PERFORM app.vorschau_wirkung_einrichten(r.db_schema);
  END LOOP;
END $$;

COMMIT;
