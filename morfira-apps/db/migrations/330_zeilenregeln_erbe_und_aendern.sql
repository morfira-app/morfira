-- Row access, second step (ADR 0628): a row can inherit its visibility through a reference, and the
-- rule can say who may change rows apart from who sees them.
--
--   rowAccess.see.inherit.field   a reference to another table of the app with a rule of its own —
--                                 the row is visible when the row it points at is (the tasks of a
--                                 project). The subquery reads the other table as the asking role,
--                                 under that table's rules; a cycle is refused by the backend.
--   rowAccess.change              { own?: {field}, roles?: [...] } — who may create, change and delete.
--                                 Without it whoever sees a row may change it (migration 328).
--
-- Policies (all permissive, combined with OR per command):
--   without `change`:  morfira_zeilen (own OR inherited) and morfira_alle (everything) FOR ALL
--   with `change`:     morfira_sehen FOR SELECT (own OR inherited OR everything; `true` if `see`
--                      restricts nothing) and morfira_aendern_{neu,aendern,loeschen} for
--                      INSERT/UPDATE/DELETE (own change field OR everything with the `change` roles)
-- The settings read are those of migration 328.
BEGIN;

-- Remove every row rule of a table — whatever this or an earlier migration named it.
CREATE OR REPLACE FUNCTION app.collection_drop_zeilen(p_schema text, p_collection text)
RETURNS void LANGUAGE plpgsql AS $$
DECLARE
  r record;
BEGIN
  IF to_regclass(format('%I.%I', p_schema, p_collection)) IS NULL THEN RETURN; END IF;
  FOR r IN
    SELECT policyname FROM pg_policies
     WHERE schemaname = p_schema AND tablename = p_collection AND policyname LIKE 'morfira\_%'
  LOOP
    EXECUTE format('DROP POLICY IF EXISTS %I ON %I.%I', r.policyname, p_schema, p_collection);
  END LOOP;
END $$;

-- “Is this row the asking person's?” for one field — a reference to the people table or a text
-- field holding the login. NULL without a field.
CREATE OR REPLACE FUNCTION app.collection_zeilen_eigen(
  p_app integer, p_schema text, p_collection text, p_feld text)
RETURNS text LANGUAGE plpgsql AS $$
DECLARE
  feldtyp text;
BEGIN
  IF p_feld IS NULL THEN RETURN NULL; END IF;
  SELECT f->>'type' INTO feldtyp
    FROM app.application_record_schema s, jsonb_array_elements(s.fields) f
   WHERE s.app_id = p_app AND s.collection = p_collection AND f->>'name' = p_feld;
  IF feldtyp = 'reference' THEN
    RETURN format('%I = (SELECT nullif(current_setting(%L, true), %L))',
      p_feld, 'morfira.zeile_ich_' || p_app, '');
  ELSIF feldtyp = 'text' THEN
    RETURN format('lower(trim(%I)) = (SELECT nullif(current_setting(%L, true), %L))',
      p_feld, 'morfira.zeile_login', '');
  END IF;
  RAISE EXCEPTION 'Zeilenregel von %.%: Feld "%" ist weder Verweis noch Text', p_schema, p_collection, p_feld
    USING ERRCODE = '22023';
END $$;

-- “Sees or changes everything”: the instance admin and runs without a human, the app's manager, and
-- the roles named.
CREATE OR REPLACE FUNCTION app.collection_zeilen_alle(p_app integer, p_rollen text[])
RETURNS text LANGUAGE sql IMMUTABLE AS $$
  SELECT format(
    '(SELECT current_setting(%L, true) = %L)'
    ' OR (SELECT current_setting(%L, true) = %L)'
    ' OR (SELECT string_to_array(nullif(current_setting(%L, true), %L), %L) && %L::text[])',
    'morfira.zeile_alle', '1',
    'morfira.zeile_alle_' || p_app, '1',
    'morfira.zeile_rollen_' || p_app, '', ',', coalesce(p_rollen, '{}'::text[]))
$$;

-- Write the row rules of one table from its schema row (idempotent). Without a setting: none,
-- row security off. Afterwards the search table follows.
CREATE OR REPLACE FUNCTION app.collection_sync_zeilen(p_app integer, p_schema text, p_collection text)
RETURNS void LANGUAGE plpgsql AS $$
DECLARE
  regel jsonb;
  sehen jsonb;
  aendern jsonb;
  rollen text[];
  aendern_rollen text[];
  eigen text;
  erbe_feld text;
  erbe_ziel text;
  erbe text;
  zeile text;
  alle text;
  sicht text;
  darf text;
BEGIN
  IF to_regclass(format('%I.%I', p_schema, p_collection)) IS NULL THEN RETURN; END IF;
  SELECT s.meta->'rowAccess' INTO regel
    FROM app.application_record_schema s
   WHERE s.app_id = p_app AND s.collection = p_collection;
  sehen := coalesce(regel->'see', '{}'::jsonb);
  aendern := regel->'change';
  PERFORM app.collection_drop_zeilen(p_schema, p_collection);

  rollen := ARRAY(SELECT jsonb_array_elements_text(coalesce(sehen->'roles', '[]'::jsonb)));
  aendern_rollen := ARRAY(SELECT jsonb_array_elements_text(coalesce(aendern->'roles', '[]'::jsonb)));
  eigen := app.collection_zeilen_eigen(p_app, p_schema, p_collection, sehen->'own'->>'field');

  erbe_feld := sehen->'inherit'->>'field';
  IF erbe_feld IS NOT NULL THEN
    SELECT f->'reference'->>'collection' INTO erbe_ziel
      FROM app.application_record_schema s, jsonb_array_elements(s.fields) f
     WHERE s.app_id = p_app AND s.collection = p_collection AND f->>'name' = erbe_feld
       AND f->>'type' = 'reference';
    IF erbe_ziel IS NULL OR to_regclass(format('%I.%I', p_schema, erbe_ziel)) IS NULL THEN
      RAISE EXCEPTION 'Zeilenregel von %.%: Feld "%" verweist auf keine Tabelle der App',
        p_schema, p_collection, erbe_feld USING ERRCODE = '22023';
    END IF;
    erbe := format('EXISTS (SELECT 1 FROM %I.%I v WHERE v.record_key = %I.%I)',
      p_schema, erbe_ziel, p_collection, erbe_feld);
  END IF;

  IF eigen IS NULL AND erbe IS NULL AND cardinality(rollen) = 0
     AND (aendern IS NULL OR (aendern->'own' IS NULL AND cardinality(aendern_rollen) = 0)) THEN
    EXECUTE format('ALTER TABLE %I.%I DISABLE ROW LEVEL SECURITY', p_schema, p_collection);
    PERFORM app.collection_sync_suche_zeilen(p_schema);
    RETURN;
  END IF;

  zeile := concat_ws(' OR ', eigen, erbe);
  alle := app.collection_zeilen_alle(p_app, rollen);

  IF aendern IS NULL OR (aendern->'own' IS NULL AND cardinality(aendern_rollen) = 0) THEN
    -- One rule for seeing and changing (migration 328).
    IF zeile <> '' THEN
      EXECUTE format('CREATE POLICY morfira_zeilen ON %I.%I USING (%s)', p_schema, p_collection, zeile);
    END IF;
    EXECUTE format('CREATE POLICY morfira_alle ON %I.%I USING (%s)', p_schema, p_collection, alle);
  ELSE
    -- Seeing: as `see` says — everyone, if it restricts nothing.
    sicht := CASE
      WHEN zeile = '' AND cardinality(rollen) = 0 THEN 'true'
      WHEN zeile = '' THEN alle
      ELSE format('(%s) OR %s', zeile, alle)
    END;
    EXECUTE format('CREATE POLICY morfira_sehen ON %I.%I FOR SELECT USING (%s)',
      p_schema, p_collection, sicht);
    -- Changing: the own rows by the `change` field, everything with the `change` roles.
    darf := concat_ws(' OR ',
      nullif(format('(%s)', app.collection_zeilen_eigen(p_app, p_schema, p_collection,
        aendern->'own'->>'field')), '()'),
      app.collection_zeilen_alle(p_app, aendern_rollen));
    EXECUTE format('CREATE POLICY morfira_aendern_neu ON %I.%I FOR INSERT WITH CHECK (%s)',
      p_schema, p_collection, darf);
    EXECUTE format('CREATE POLICY morfira_aendern_aendern ON %I.%I FOR UPDATE USING (%s) WITH CHECK (%s)',
      p_schema, p_collection, darf, darf);
    EXECUTE format('CREATE POLICY morfira_aendern_loeschen ON %I.%I FOR DELETE USING (%s)',
      p_schema, p_collection, darf);
  END IF;
  EXECUTE format('ALTER TABLE %I.%I ENABLE ROW LEVEL SECURITY', p_schema, p_collection);
  PERFORM app.collection_sync_suche_zeilen(p_schema);
END $$;

COMMIT;
