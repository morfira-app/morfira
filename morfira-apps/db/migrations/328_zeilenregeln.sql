-- Row access (ADR 0625): who sees which rows, enforced by the database (row-level security).
--
-- The schema row is the truth (`application_record_schema.meta->'rowAccess'`); these functions write
-- the policies from it — the same way `collection_sync_schutz` writes the protection triggers. They
-- run as the owner `app_owner` (the DDL service); the runtime roles (`app_rt`, `<schema>__lesen`,
-- `<schema>__schreiben`, `app_reader`) are neither owner nor superuser, so the policies apply to them.
--
-- The backend writes who is asking into every transaction (`apps/backend/src/db/row-scope.ts`), as
-- transaction-local settings whose names carry the app — the key of a person in one app must never
-- fit a row of another:
--   morfira.zeile_alle            '1' — sees everything everywhere (instance admin, runs without a human)
--   morfira.zeile_login           the login, lower case — for a text field holding the login
--   morfira.zeile_alle_<app>      '1' — sees everything in this app (its manager)
--   morfira.zeile_ich_<app>       the person's row in the app's people table (`${user.RECORD}`)
--   morfira.zeile_rollen_<app>    the person's app roles, comma-separated
-- Without a setting nobody is meant: the rule shows nothing. Each setting is read in a subquery, so
-- Postgres evaluates it once per statement and not per row (spike V1: 17 instead of 139 ms).
BEGIN;

-- Remove the row rules of a table (before a type change of its field, or when the rule goes away).
CREATE OR REPLACE FUNCTION app.collection_drop_zeilen(p_schema text, p_collection text)
RETURNS void LANGUAGE plpgsql AS $$
BEGIN
  IF to_regclass(format('%I.%I', p_schema, p_collection)) IS NULL THEN RETURN; END IF;
  EXECUTE format('DROP POLICY IF EXISTS morfira_zeilen ON %I.%I', p_schema, p_collection);
  EXECUTE format('DROP POLICY IF EXISTS morfira_alle ON %I.%I', p_schema, p_collection);
END $$;

-- The search table of an app schema holds the text of every row. A hit is visible when its row
-- is: the subquery reads the protected table as the asking role, under that table's rules.
CREATE OR REPLACE FUNCTION app.collection_sync_suche_zeilen(p_schema text)
RETURNS void LANGUAGE plpgsql AS $$
DECLARE
  faelle text := '';
  r record;
BEGIN
  IF to_regclass(format('%I._suche', p_schema)) IS NULL THEN RETURN; END IF;
  EXECUTE format('DROP POLICY IF EXISTS morfira_zeilen ON %I._suche', p_schema);
  FOR r IN
    SELECT c.relname
      FROM pg_class c JOIN pg_namespace n ON n.oid = c.relnamespace
     WHERE n.nspname = p_schema AND c.relkind = 'r' AND c.relrowsecurity AND c.relname <> '_suche'
     ORDER BY c.relname
  LOOP
    faelle := faelle || format(
      ' WHEN %L THEN EXISTS (SELECT 1 FROM %I.%I t WHERE t.record_key = _suche.record_key)',
      r.relname, p_schema, r.relname);
  END LOOP;
  IF faelle = '' THEN
    EXECUTE format('ALTER TABLE %I._suche DISABLE ROW LEVEL SECURITY', p_schema);
    RETURN;
  END IF;
  EXECUTE format('ALTER TABLE %I._suche ENABLE ROW LEVEL SECURITY', p_schema);
  EXECUTE format('CREATE POLICY morfira_zeilen ON %I._suche USING (CASE collection%s ELSE true END)',
    p_schema, faelle);
END $$;

-- Write the row rules of one table from its schema row (idempotent). Without a setting: none,
-- row security off. Afterwards the search table follows.
CREATE OR REPLACE FUNCTION app.collection_sync_zeilen(p_app integer, p_schema text, p_collection text)
RETURNS void LANGUAGE plpgsql AS $$
DECLARE
  sehen jsonb;
  feld text;
  feldtyp text;
  rollen text[];
  eigen text;
BEGIN
  IF to_regclass(format('%I.%I', p_schema, p_collection)) IS NULL THEN RETURN; END IF;
  SELECT s.meta->'rowAccess'->'see' INTO sehen
    FROM app.application_record_schema s
   WHERE s.app_id = p_app AND s.collection = p_collection;
  PERFORM app.collection_drop_zeilen(p_schema, p_collection);
  feld := sehen->'own'->>'field';
  rollen := ARRAY(SELECT jsonb_array_elements_text(coalesce(sehen->'roles', '[]'::jsonb)));
  IF feld IS NULL AND cardinality(rollen) = 0 THEN
    EXECUTE format('ALTER TABLE %I.%I DISABLE ROW LEVEL SECURITY', p_schema, p_collection);
    PERFORM app.collection_sync_suche_zeilen(p_schema);
    RETURN;
  END IF;

  IF feld IS NOT NULL THEN
    SELECT f->>'type' INTO feldtyp
      FROM app.application_record_schema s, jsonb_array_elements(s.fields) f
     WHERE s.app_id = p_app AND s.collection = p_collection AND f->>'name' = feld;
    IF feldtyp = 'reference' THEN
      eigen := format('%I = (SELECT nullif(current_setting(%L, true), %L))',
        feld, 'morfira.zeile_ich_' || p_app, '');
    ELSIF feldtyp = 'text' THEN
      eigen := format('lower(trim(%I)) = (SELECT nullif(current_setting(%L, true), %L))',
        feld, 'morfira.zeile_login', '');
    ELSE
      RAISE EXCEPTION 'Zeilenregel von %.%: Feld "%" ist weder Verweis noch Text', p_schema, p_collection, feld
        USING ERRCODE = '22023';
    END IF;
    EXECUTE format('CREATE POLICY morfira_zeilen ON %I.%I USING (%s)', p_schema, p_collection, eigen);
  END IF;

  EXECUTE format(
    'CREATE POLICY morfira_alle ON %I.%I USING ('
    '(SELECT current_setting(%L, true) = %L)'
    ' OR (SELECT current_setting(%L, true) = %L)'
    ' OR (SELECT string_to_array(nullif(current_setting(%L, true), %L), %L) && %L::text[]))',
    p_schema, p_collection,
    'morfira.zeile_alle', '1',
    'morfira.zeile_alle_' || p_app, '1',
    'morfira.zeile_rollen_' || p_app, '', ',', rollen);
  EXECUTE format('ALTER TABLE %I.%I ENABLE ROW LEVEL SECURITY', p_schema, p_collection);
  PERFORM app.collection_sync_suche_zeilen(p_schema);
END $$;

COMMIT;
