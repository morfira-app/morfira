-- 170 — Collection = real table in the schema of its app (ADR 0211).
--
-- Until now all collections of all apps lived as JSONB rows in `app.application_record`. From here on
-- every collection has a table of its own, `<application.db_schema>.<collection>`, with typed columns,
-- real constraints (NOT NULL, UNIQUE, CHECK of the choice values, foreign keys) and fixed columns
-- `record_key`, `_erstellt`, `_geaendert`, `_anonymisiert`.
--
-- **One source for the structure:** the functions below create columns, tables, foreign keys
-- and triggers — this migration uses them for the existing data, the backend's DDL service
-- (`services/records/ddl.ts`) for every later creation and change. Otherwise there would be two
-- implementations of the same type mapping, and they would drift apart.
--
-- **History and search via trigger** (O5/O6): every write path — platform, action query, SQL —
-- ends up in `app.application_record_history` (author from `set_config('autarki.user', …, true)`)
-- and in the search table `<schema>._suche`.
--
-- **The existing data moves**, with checks BEFORE copying: collections without a schema, invalid
-- names, fields outside the schema, values that cannot be converted, missing required values, invalid
-- choice values, duplicate unique values — every finding aborts with a list, the migration
-- rolls back, and upgrade.sh restores the backup. After that the old table is called
-- `app.application_record_alt` (for one version, for the return path by hand).

BEGIN;

-- ── Building blocks ───────────────────────────────────────────────────────────

-- Names for constraints: deterministic and under 63 bytes, the same in the backend (`constraintName`).
CREATE OR REPLACE FUNCTION app.collection_constraint_name(collection text, field text, kind text)
RETURNS text LANGUAGE sql IMMUTABLE AS $$
  SELECT 'c_' || left(md5(collection || '.' || field || '.' || kind), 24)
$$;

-- Field type → column type. `select` and `reference` are text; `text` too.
CREATE OR REPLACE FUNCTION app.collection_column_type(field_type text)
RETURNS text LANGUAGE sql IMMUTABLE AS $$
  SELECT CASE field_type
    WHEN 'number' THEN 'numeric'
    WHEN 'boolean' THEN 'boolean'
    WHEN 'date' THEN 'date'
    WHEN 'datetime' THEN 'timestamptz'
    ELSE 'text'
  END
$$;

-- Whether a value (as text) fits the column type — by the rules of the field-type registry
-- (apps/backend/src/services/records/field-types/builtin.ts), not by Postgres' leniency on input.
-- `pg_input_is_valid` alone is too generous: under `DateStyle MDY` it reads `03.08.2014` as
-- 8 March, accepts `NaN`/`Infinity` as a number and `yes`/`on` as a boolean. A change that
-- interprets like that silently corrupts; so only what the registry would also accept on write counts.
-- Single source for the move of existing data, type change (ddl.ts) and impact measurement (schema-impact.ts).
CREATE OR REPLACE FUNCTION app.collection_value_fits(v text, column_type text)
RETURNS boolean LANGUAGE sql IMMUTABLE AS $$
  SELECT CASE
    WHEN v IS NULL THEN true
    WHEN column_type = 'numeric' THEN
      v ~ '^\s*[-+]?([0-9]+(\.[0-9]*)?|\.[0-9]+)([eE][-+]?[0-9]+)?\s*$'
    WHEN column_type = 'boolean' THEN v IN ('true', 'false', '1', '0')
    WHEN column_type = 'date' THEN
      v ~ '^[0-9]{4}-[0-9]{2}-[0-9]{2}$' AND pg_input_is_valid(v, 'date')
    WHEN column_type = 'timestamptz' THEN
      v ~ '^[0-9]{4}-[0-9]{2}-[0-9]{2}' AND pg_input_is_valid(v, 'timestamptz')
    ELSE true
  END
$$;

-- The column definition of a field: type, default, required, choice values. Foreign keys come
-- separately (`collection_add_foreign_keys`), because they presuppose the target table.
CREATE OR REPLACE FUNCTION app.collection_column_sql(collection text, field jsonb)
RETURNS text LANGUAGE plpgsql IMMUTABLE AS $$
DECLARE
  name text := field->>'name';
  typ text := app.collection_column_type(field->>'type');
  s text;
BEGIN
  IF name IS NULL OR name !~ '^[a-z][a-z0-9_]{0,62}$' THEN
    RAISE EXCEPTION 'Ungültiger Feldname "%" in Collection "%" — erlaubt: Kleinbuchstaben, Ziffern, _', name, collection;
  END IF;
  s := format('%I %s', name, typ);
  IF field ? 'default' AND jsonb_typeof(field->'default') NOT IN ('null', 'object', 'array') THEN
    s := s || format(' DEFAULT %L::%s', field->>'default', typ);
  END IF;
  IF coalesce((field->>'required')::boolean, false) THEN
    s := s || ' NOT NULL';
  END IF;
  IF field->>'type' = 'select' AND jsonb_typeof(field->'options') = 'array'
     AND jsonb_array_length(field->'options') > 0 THEN
    s := s || format(' CONSTRAINT %I CHECK (%I = ANY (%L::text[]))',
      app.collection_constraint_name(collection, name, 'auswahl'), name,
      ARRAY(SELECT jsonb_array_elements_text(field->'options')));
  END IF;
  RETURN s;
END $$;

-- Maintains `_geaendert` on every change — also on an action query that does not set it.
-- Exception: the anonymizing of retention (sets `_anonymisiert`) does not move the timestamp,
-- otherwise a delete rule on `updated_at` would consider the record young again.
CREATE OR REPLACE FUNCTION app.collection_geaendert()
RETURNS trigger LANGUAGE plpgsql AS $$
BEGIN
  IF NEW._anonymisiert IS DISTINCT FROM OLD._anonymisiert THEN
    NEW._geaendert := OLD._geaendert;
  ELSE
    NEW._geaendert := now();
  END IF;
  RETURN NEW;
END $$;

-- History (O5) and search table (O6). SECURITY DEFINER: the runtime role needs no permission on
-- the history, and an action query cannot bypass it. Arguments: app ID, collection.
CREATE OR REPLACE FUNCTION app.collection_protokoll()
RETURNS trigger LANGUAGE plpgsql SECURITY DEFINER SET search_path = pg_catalog, public AS $$
DECLARE
  zeile jsonb;
  schluessel text;
  text_neu text;
BEGIN
  IF TG_OP = 'DELETE' THEN
    schluessel := OLD.record_key;
  ELSE
    schluessel := NEW.record_key;
    zeile := jsonb_strip_nulls(to_jsonb(NEW) - 'record_key' - '_erstellt' - '_geaendert' - '_anonymisiert');
  END IF;

  INSERT INTO app.application_record_history (app_id, collection, record_key, action, data, changed_by)
  VALUES (TG_ARGV[0]::int, TG_ARGV[1], schluessel,
          CASE TG_OP WHEN 'INSERT' THEN 'create' WHEN 'UPDATE' THEN 'update' ELSE 'delete' END,
          zeile, nullif(current_setting('autarki.user', true), ''));

  IF TG_OP <> 'INSERT' AND (TG_OP = 'DELETE' OR OLD.record_key IS DISTINCT FROM NEW.record_key) THEN
    EXECUTE format('DELETE FROM %I._suche WHERE collection = $1 AND record_key = $2', TG_TABLE_SCHEMA)
      USING TG_ARGV[1], OLD.record_key;
  END IF;
  IF TG_OP <> 'DELETE' THEN
    SELECT coalesce(string_agg(value, ' '), '') INTO text_neu FROM jsonb_each_text(zeile);
    EXECUTE format(
      'INSERT INTO %I._suche (collection, record_key, text) VALUES ($1, $2, $3)
       ON CONFLICT (collection, record_key) DO UPDATE SET text = EXCLUDED.text', TG_TABLE_SCHEMA)
      USING TG_ARGV[1], schluessel, text_neu;
  END IF;
  RETURN NULL;
END $$;

-- Search table of an app schema (trigram index; expressions there must be IMMUTABLE).
CREATE OR REPLACE FUNCTION app.collection_ensure_search(schema_name text)
RETURNS void LANGUAGE plpgsql AS $$
BEGIN
  EXECUTE format('CREATE TABLE IF NOT EXISTS %I._suche (
    collection text NOT NULL, record_key text NOT NULL, text text NOT NULL,
    PRIMARY KEY (collection, record_key))', schema_name);
  EXECUTE format('CREATE INDEX IF NOT EXISTS _suche_text_trgm ON %I._suche USING gin (text public.gin_trgm_ops)',
    schema_name);
END $$;

-- Triggers of a collection table (idempotent).
CREATE OR REPLACE FUNCTION app.collection_attach_triggers(app_id int, schema_name text, collection text)
RETURNS void LANGUAGE plpgsql AS $$
BEGIN
  PERFORM app.collection_ensure_search(schema_name);
  EXECUTE format('DROP TRIGGER IF EXISTS autarki_geaendert ON %I.%I', schema_name, collection);
  EXECUTE format('CREATE TRIGGER autarki_geaendert BEFORE UPDATE ON %I.%I
    FOR EACH ROW EXECUTE FUNCTION app.collection_geaendert()', schema_name, collection);
  EXECUTE format('DROP TRIGGER IF EXISTS autarki_protokoll ON %I.%I', schema_name, collection);
  EXECUTE format('CREATE TRIGGER autarki_protokoll AFTER INSERT OR UPDATE OR DELETE ON %I.%I
    FOR EACH ROW EXECUTE FUNCTION app.collection_protokoll(%L, %L)',
    schema_name, collection, app_id::text, collection);
END $$;

-- Create a collection table: fixed columns, fields, unique fields (also the key field),
-- triggers. Foreign keys afterward with `collection_add_foreign_keys`.
CREATE OR REPLACE FUNCTION app.collection_create_table(
  app_id int, schema_name text, collection text, fields jsonb, key_field text)
RETURNS void LANGUAGE plpgsql AS $$
DECLARE
  cols text := '';
  f jsonb;
BEGIN
  IF collection IS NULL OR collection !~ '^[a-z][a-z0-9_]{0,62}$' THEN
    RAISE EXCEPTION 'Ungültiger Collection-Name "%" — erlaubt: Kleinbuchstaben, Ziffern, _', collection;
  END IF;
  FOR f IN SELECT * FROM jsonb_array_elements(coalesce(fields, '[]'::jsonb)) LOOP
    cols := cols || ', ' || app.collection_column_sql(collection, f);
  END LOOP;
  EXECUTE format('CREATE TABLE %I.%I (
      record_key text PRIMARY KEY DEFAULT gen_random_uuid()::text%s,
      _erstellt timestamptz NOT NULL DEFAULT now(),
      _geaendert timestamptz NOT NULL DEFAULT now(),
      _anonymisiert timestamptz)', schema_name, collection, cols);
  FOR f IN SELECT * FROM jsonb_array_elements(coalesce(fields, '[]'::jsonb)) LOOP
    IF coalesce((f->>'unique')::boolean, false) OR f->>'name' = key_field THEN
      EXECUTE format('ALTER TABLE %I.%I ADD CONSTRAINT %I UNIQUE (%I)', schema_name, collection,
        app.collection_constraint_name(collection, f->>'name', 'eindeutig'), f->>'name');
    END IF;
  END LOOP;
  PERFORM app.collection_attach_triggers(app_id, schema_name, collection);
END $$;

-- Foreign keys of the reference fields (O2): default “Integrität erzwingen” (enforce integrity) with
-- ON DELETE RESTRICT, selectable SET NULL / CASCADE, `enforce: false` = none. NOT VALID: existing
-- dangling references (allowed so far) do not block creation; every new row is checked. Idempotent.
CREATE OR REPLACE FUNCTION app.collection_add_foreign_keys(schema_name text, collection text, fields jsonb)
RETURNS void LANGUAGE plpgsql AS $$
DECLARE
  f jsonb;
  ziel text;
  name text;
  bei_loeschen text;
BEGIN
  FOR f IN SELECT * FROM jsonb_array_elements(coalesce(fields, '[]'::jsonb)) LOOP
    CONTINUE WHEN f->>'type' <> 'reference' OR f->'reference'->>'collection' IS NULL;
    CONTINUE WHEN NOT coalesce((f->'reference'->>'enforce')::boolean, true);
    ziel := f->'reference'->>'collection';
    CONTINUE WHEN to_regclass(format('%I.%I', schema_name, ziel)) IS NULL;
    name := app.collection_constraint_name(collection, f->>'name', 'verweis');
    CONTINUE WHEN EXISTS (SELECT 1 FROM pg_constraint WHERE conname = name
                          AND conrelid = to_regclass(format('%I.%I', schema_name, collection)));
    bei_loeschen := CASE f->'reference'->>'onDelete'
      WHEN 'set_null' THEN 'SET NULL' WHEN 'cascade' THEN 'CASCADE' ELSE 'RESTRICT' END;
    EXECUTE format('ALTER TABLE %I.%I ADD CONSTRAINT %I FOREIGN KEY (%I) REFERENCES %I.%I (record_key)
      ON DELETE %s NOT VALID', schema_name, collection, name, f->>'name', schema_name, ziel, bei_loeschen);
  END LOOP;
END $$;

-- Empty strings in non-text fields count as “no value” — that is how the JSONB data treated them
-- (`validateAndCoerce`), and `''::numeric` would be an error.
CREATE OR REPLACE FUNCTION app.collection_clean(data jsonb, fields jsonb)
RETURNS jsonb LANGUAGE sql IMMUTABLE AS $$
  SELECT coalesce(jsonb_object_agg(e.key, e.value), '{}'::jsonb)
    FROM jsonb_each(coalesce(data, '{}'::jsonb)) e
    LEFT JOIN jsonb_array_elements(fields) f ON f->>'name' = e.key
   WHERE jsonb_typeof(e.value) <> 'null'
     AND NOT (e.value = '""'::jsonb AND coalesce(f->>'type', 'text') <> 'text')
$$;

-- ── Move existing data ────────────────────────────────────────────────────────

DO $$
DECLARE
  befunde text[] := ARRAY[]::text[];
  liste text[];
  s record;
  f jsonb;
  typ text;
  n bigint;
  beispiele text;
BEGIN
  IF to_regclass('app.application_record') IS NULL THEN
    RETURN; -- already moved
  END IF;

  -- (1) Records without a schema (O1: every collection has one)
  SELECT coalesce(array_agg(DISTINCT format('App %s: Collection "%s" hat Datensätze, aber kein Schema', r.app_id, r.collection)), ARRAY[]::text[])
    INTO liste
    FROM app.application_record r
    LEFT JOIN app.application_record_schema rs ON rs.app_id = r.app_id AND rs.collection = r.collection
   WHERE rs.id IS NULL;
  befunde := befunde || liste;

  FOR s IN
    SELECT rs.app_id, a.db_schema, rs.collection, rs.fields, rs.key_field
      FROM app.application_record_schema rs JOIN app.application a ON a.id = rs.app_id
     ORDER BY rs.app_id, rs.collection
  LOOP
    -- (2) Names (O4)
    IF s.collection !~ '^[a-z][a-z0-9_]{0,62}$' THEN
      befunde := befunde || format('App %s: Collection-Name "%s" ist ungültig', s.app_id, s.collection);
      CONTINUE;
    END IF;
    FOR f IN SELECT * FROM jsonb_array_elements(coalesce(s.fields, '[]'::jsonb)) LOOP
      IF f->>'name' IS NULL OR f->>'name' !~ '^[a-z][a-z0-9_]{0,62}$' THEN
        befunde := befunde || format('App %s / %s: Feldname "%s" ist ungültig', s.app_id, s.collection, f->>'name');
      END IF;
    END LOOP;

    -- (3) Fields outside the schema — they were lost in the move
    SELECT string_agg(DISTINCT k, ', ') INTO beispiele
      FROM app.application_record r, jsonb_object_keys(r.data) k
     WHERE r.app_id = s.app_id AND r.collection = s.collection
       AND NOT EXISTS (SELECT 1 FROM jsonb_array_elements(s.fields) x WHERE x->>'name' = k);
    IF beispiele IS NOT NULL THEN
      befunde := befunde || format('App %s / %s: Felder ohne Schema-Eintrag: %s', s.app_id, s.collection, beispiele);
    END IF;

    -- (4) per field: convertible, required, choice, unique
    FOR f IN SELECT * FROM jsonb_array_elements(coalesce(s.fields, '[]'::jsonb)) LOOP
      typ := app.collection_column_type(f->>'type');
      IF typ <> 'text' THEN
        SELECT count(*), string_agg(r.record_key, ', ' ORDER BY r.record_key)
          INTO n, beispiele
          FROM app.application_record r
         WHERE r.app_id = s.app_id AND r.collection = s.collection
           AND app.collection_clean(r.data, s.fields) ? (f->>'name')
           AND NOT app.collection_value_fits(app.collection_clean(r.data, s.fields)->>(f->>'name'), typ);
        IF n > 0 THEN
          befunde := befunde || format('App %s / %s.%s: %s Wert(e) nicht als %s lesbar (Schlüssel: %s)',
            s.app_id, s.collection, f->>'name', n, typ, left(beispiele, 200));
        END IF;
      END IF;
      IF coalesce((f->>'required')::boolean, false) THEN
        SELECT count(*) INTO n FROM app.application_record r
         WHERE r.app_id = s.app_id AND r.collection = s.collection
           AND NOT (app.collection_clean(r.data, s.fields) ? (f->>'name'));
        IF n > 0 THEN
          befunde := befunde || format('App %s / %s.%s: Pflichtfeld fehlt in %s Datensatz/Datensätzen',
            s.app_id, s.collection, f->>'name', n);
        END IF;
      END IF;
      IF f->>'type' = 'select' AND jsonb_typeof(f->'options') = 'array' AND jsonb_array_length(f->'options') > 0 THEN
        SELECT string_agg(DISTINCT r.data->>(f->>'name'), ', ') INTO beispiele
          FROM app.application_record r
         WHERE r.app_id = s.app_id AND r.collection = s.collection
           AND app.collection_clean(r.data, s.fields) ? (f->>'name')
           AND NOT (f->'options' ? (r.data->>(f->>'name')));
        IF beispiele IS NOT NULL THEN
          befunde := befunde || format('App %s / %s.%s: Werte außerhalb der Auswahl: %s',
            s.app_id, s.collection, f->>'name', left(beispiele, 200));
        END IF;
      END IF;
      IF coalesce((f->>'unique')::boolean, false) OR f->>'name' = s.key_field THEN
        SELECT string_agg(v, ', ') INTO beispiele FROM (
          SELECT r.data->>(f->>'name') AS v FROM app.application_record r
           WHERE r.app_id = s.app_id AND r.collection = s.collection
             AND app.collection_clean(r.data, s.fields) ? (f->>'name')
           GROUP BY 1 HAVING count(*) > 1 LIMIT 10) d;
        IF beispiele IS NOT NULL THEN
          befunde := befunde || format('App %s / %s.%s: doppelte Werte in einem eindeutigen Feld: %s',
            s.app_id, s.collection, f->>'name', beispiele);
        END IF;
      END IF;
    END LOOP;
  END LOOP;

  IF array_length(befunde, 1) > 0 THEN
    RAISE EXCEPTION E'Umzug der Collections in echte Tabellen abgebrochen — % Befund(e):\n- %',
      array_length(befunde, 1), array_to_string(befunde, E'\n- ');
  END IF;

  -- (5) Create tables, copy existing data (triggers off: the existing data is not a new entry of the
  -- history), fill the search table, triggers on.
  FOR s IN
    SELECT rs.app_id, a.db_schema, rs.collection, rs.fields, rs.key_field
      FROM app.application_record_schema rs JOIN app.application a ON a.id = rs.app_id
     ORDER BY rs.app_id, rs.collection
  LOOP
    EXECUTE format('CREATE SCHEMA IF NOT EXISTS %I', s.db_schema);
    PERFORM app.collection_create_table(s.app_id, s.db_schema, s.collection, s.fields, s.key_field);
    EXECUTE format('ALTER TABLE %I.%I DISABLE TRIGGER autarki_protokoll', s.db_schema, s.collection);
    EXECUTE format(
      'INSERT INTO %1$I.%2$I SELECT (jsonb_populate_record(NULL::%1$I.%2$I,
          app.collection_clean(r.data, $3) || jsonb_build_object(
            ''record_key'', r.record_key, ''_erstellt'', r.created_at,
            ''_geaendert'', r.updated_at, ''_anonymisiert'', r.anonymized_at))).*
         FROM app.application_record r WHERE r.app_id = $1 AND r.collection = $2',
      s.db_schema, s.collection) USING s.app_id, s.collection, s.fields;
    EXECUTE format(
      'INSERT INTO %1$I._suche (collection, record_key, text)
       SELECT $1, t.record_key, coalesce((SELECT string_agg(value, '' '') FROM jsonb_each_text(
           to_jsonb(t) - ''record_key'' - ''_erstellt'' - ''_geaendert'' - ''_anonymisiert'')), '''')
         FROM %1$I.%2$I t', s.db_schema, s.collection) USING s.collection;
    EXECUTE format('ALTER TABLE %I.%I ENABLE TRIGGER autarki_protokoll', s.db_schema, s.collection);
  END LOOP;

  -- (6) Foreign keys, once all tables exist
  FOR s IN
    SELECT a.db_schema, rs.collection, rs.fields
      FROM app.application_record_schema rs JOIN app.application a ON a.id = rs.app_id
  LOOP
    PERFORM app.collection_add_foreign_keys(s.db_schema, s.collection, s.fields);
  END LOOP;

  -- (7) The old table stays around for one version — only for looking things up.
  ALTER TABLE app.application_record RENAME TO application_record_alt;
END $$;

COMMIT;
