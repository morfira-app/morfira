-- 235_demo_datensaetze.sql
-- Demo records alongside lock and retention (demo finding A11, U26; ADR 0394).
--
-- In the architecture office the assistant created sample invoices. The table had `lock` and
-- `retention { years: 8 }` (ADR 0320) — the samples were thus undeletable until 2034, and even
-- “Änderungen verwerfen” (discard changes) did not take them back. Now the assistant can create sample data as **demo**
-- (`write_record` with `demo: true`): lock and retention do not apply to them, and
-- “Demo-Daten entfernen” (remove demo data) clears them away.
--
-- An exception to the lock is a door past the GoBD protection. That is why it is narrow:
--   * Marking happens only via `app.demo_markieren` — and only a row that **the own transaction**
--     created (`_erstellt = now()`, the start time of the transaction). A real invoice can
--     never be declared a demo afterward: its `_erstellt` is older, and the protection does not let it be
--     changed on locked and retained rows.
--   * The runtime role does not write the watch list `app.demo_record` itself (only the functions).
--   * The mark hangs on `record_key` **and** `_erstellt`: a later real row with the same
--     key is not a demo.

BEGIN;

CREATE TABLE IF NOT EXISTS app.demo_record (
  app_id     integer     NOT NULL REFERENCES app.application(id) ON DELETE CASCADE,
  collection text        NOT NULL,
  record_key text        NOT NULL,
  erstellt   timestamptz NOT NULL,
  PRIMARY KEY (app_id, collection, record_key)
);
COMMENT ON TABLE app.demo_record IS
  'Demo-Datensätze (ADR 0394): ohne Festschreiben und Aufbewahrung, entfernbar. Geschrieben nur über app.demo_markieren/app.demo_entfernen.';

DO $$
BEGIN
  IF EXISTS (SELECT 1 FROM pg_roles WHERE rolname = 'app_rt') THEN
    REVOKE INSERT, UPDATE, DELETE, TRUNCATE ON app.demo_record FROM app_rt;
  END IF;
END $$;

-- Is a row a demo record? Via the schema of the app, so that renaming (ADR 0269) moves along.
CREATE OR REPLACE FUNCTION app.collection_ist_demo(
  p_schema text, p_collection text, p_key text, p_erstellt timestamptz)
RETURNS boolean LANGUAGE sql STABLE SECURITY DEFINER SET search_path = pg_catalog, public AS $$
  SELECT EXISTS (
    SELECT 1 FROM app.demo_record d JOIN app.application a ON a.id = d.app_id
     WHERE a.db_schema = p_schema AND d.collection = p_collection
       AND d.record_key = p_key AND d.erstellt = p_erstellt)
$$;

-- Mark a row created in THIS transaction as a demo.
CREATE OR REPLACE FUNCTION app.demo_markieren(p_app int, p_collection text, p_key text)
RETURNS void LANGUAGE plpgsql SECURITY DEFINER SET search_path = pg_catalog, public AS $$
DECLARE
  schema_name text;
  erstellt timestamptz;
BEGIN
  SELECT a.db_schema INTO schema_name FROM app.application a WHERE a.id = p_app;
  IF schema_name IS NULL OR NOT EXISTS (
       SELECT 1 FROM app.application_record_schema s
        WHERE s.app_id = p_app AND s.collection = p_collection) THEN
    RAISE EXCEPTION 'app % has no table "%"', p_app, p_collection;
  END IF;
  EXECUTE format('SELECT _erstellt FROM %I.%I WHERE record_key = $1', schema_name, p_collection)
    INTO erstellt USING p_key;
  IF erstellt IS NULL THEN
    RAISE EXCEPTION 'record "%" not found in "%"', p_key, p_collection;
  END IF;
  IF erstellt <> now() THEN
    RAISE EXCEPTION 'record "%" was not created in this transaction — only new records can be demo data', p_key
      USING ERRCODE = 'AK003';
  END IF;
  INSERT INTO app.demo_record (app_id, collection, record_key, erstellt)
  VALUES (p_app, p_collection, p_key, erstellt)
  ON CONFLICT (app_id, collection, record_key) DO UPDATE SET erstellt = EXCLUDED.erstellt;
END $$;

-- Delete all demo records of an app. If demo rows reference each other (items → invoice),
-- deletion runs in rounds until nothing more goes. If a REAL row references a demo row, that one
-- stays and the call fails with the location — nothing is half-deleted.
-- Returns the number of deleted rows per table. Author and run are set by the caller (morfira.user/run).
CREATE OR REPLACE FUNCTION app.demo_entfernen(p_app int)
RETURNS jsonb LANGUAGE plpgsql SECURITY DEFINER SET search_path = pg_catalog, public AS $$
DECLARE
  schema_name text;
  r record;
  n bigint;
  fortschritt boolean;
  ergebnis jsonb := '{}'::jsonb;
  fehler text;
BEGIN
  SELECT a.db_schema INTO schema_name FROM app.application a WHERE a.id = p_app;
  IF schema_name IS NULL THEN RETURN ergebnis; END IF;
  LOOP
    fortschritt := false;
    FOR r IN SELECT d.collection FROM app.demo_record d WHERE d.app_id = p_app GROUP BY d.collection LOOP
      BEGIN
        EXECUTE format(
          'DELETE FROM %I.%I t USING app.demo_record d
            WHERE d.app_id = $1 AND d.collection = $2
              AND d.record_key = t.record_key AND d.erstellt = t._erstellt',
          schema_name, r.collection) USING p_app, r.collection;
        GET DIAGNOSTICS n = ROW_COUNT;
        DELETE FROM app.demo_record d WHERE d.app_id = p_app AND d.collection = r.collection;
        ergebnis := ergebnis || jsonb_build_object(r.collection, n);
        fortschritt := true;
      EXCEPTION
        WHEN foreign_key_violation THEN
          fehler := SQLERRM;
        WHEN undefined_table THEN
          -- The table no longer exists — its marks are moot.
          DELETE FROM app.demo_record d WHERE d.app_id = p_app AND d.collection = r.collection;
          fortschritt := true;
      END;
    END LOOP;
    EXIT WHEN NOT fortschritt OR NOT EXISTS (SELECT 1 FROM app.demo_record d WHERE d.app_id = p_app);
  END LOOP;
  IF EXISTS (SELECT 1 FROM app.demo_record d WHERE d.app_id = p_app) THEN
    RAISE EXCEPTION 'demo records are still referenced by records that are not demo data: %', fehler
      USING ERRCODE = 'AK004';
  END IF;
  RETURN ergebnis;
END $$;

-- Demo rows do not count as protected for emptying, deleting table and app, changing structure.
CREATE OR REPLACE FUNCTION app.collection_geschuetzte_zeilen(
  p_schema text, p_collection text, cfg jsonb, art text)
RETURNS bigint LANGUAGE plpgsql STABLE AS $$
DECLARE
  anzahl bigint;
  wert text := 'NULL::text';
BEGIN
  IF cfg IS NULL THEN RETURN 0; END IF;
  IF cfg ? 'lock' THEN
    wert := format('(to_jsonb(t) ->> %L)', cfg->'lock'->>'field');
  END IF;
  EXECUTE format('SELECT count(*) FROM %I.%I t WHERE app.collection_geschuetzt($1, t._erstellt, %s, $2)
                    AND NOT app.collection_ist_demo(%L, %L, t.record_key, t._erstellt)',
                 p_schema, p_collection, wert, p_schema, p_collection)
    INTO anzahl USING cfg, art;
  RETURN anzahl;
END $$;

CREATE OR REPLACE FUNCTION app.collection_schutz()
RETURNS trigger LANGUAGE plpgsql SECURITY DEFINER SET search_path = pg_catalog, public AS $$
DECLARE
  cfg jsonb := TG_ARGV[0]::jsonb;
  feld text := cfg->'lock'->>'field';
  alt jsonb := to_jsonb(OLD);
  neu jsonb;
  alt_wert text;
  gesperrt boolean;
  erlaubt text[];
  geaendert text[];
  ende date;
BEGIN
  -- Demo records (ADR 0394) are no receipt: no lock, no retention.
  IF app.collection_ist_demo(TG_TABLE_SCHEMA, TG_TABLE_NAME, OLD.record_key, OLD._erstellt) THEN
    RETURN CASE WHEN TG_OP = 'DELETE' THEN OLD ELSE NEW END;
  END IF;
  alt_wert := CASE WHEN feld IS NOT NULL THEN alt->>feld END;
  gesperrt := app.collection_gesperrt(cfg, alt_wert);

  IF TG_OP = 'DELETE' THEN
    IF app.collection_geschuetzt(cfg, OLD._erstellt, alt_wert, 'loeschen') THEN
      IF app.collection_in_pflicht(cfg, OLD._erstellt, alt_wert) THEN
        ende := app.collection_pflicht_ende((cfg->'retention'->>'years')::int, OLD._erstellt);
        RAISE EXCEPTION 'record "%" must be kept until %', OLD.record_key, ende - 1
          USING ERRCODE = 'AK002',
                DETAIL = jsonb_build_object('recordKey', OLD.record_key, 'keepUntil', ende - 1)::text;
      END IF;
      RAISE EXCEPTION 'record "%" is locked and cannot be deleted', OLD.record_key
        USING ERRCODE = 'AK001',
              DETAIL = jsonb_build_object('recordKey', OLD.record_key, 'field', feld)::text;
    END IF;
    RETURN OLD;
  END IF;

  neu := to_jsonb(NEW);
  IF gesperrt THEN
    -- Only the lock field (within the locked values) and `editable` may be changed.
    erlaubt := ARRAY['_geaendert', feld]
      || coalesce(ARRAY(SELECT jsonb_array_elements_text(cfg->'lock'->'editable')), ARRAY[]::text[]);
    SELECT coalesce(array_agg(k ORDER BY k), ARRAY[]::text[]) INTO geaendert
      FROM jsonb_object_keys(neu) k
     WHERE k <> ALL (erlaubt) AND neu->k IS DISTINCT FROM alt->k;
    IF NOT app.collection_gesperrt(cfg, neu->>feld) THEN
      geaendert := geaendert || feld;
    END IF;
    IF cardinality(geaendert) > 0 THEN
      RAISE EXCEPTION 'record "%" is locked — % cannot change', OLD.record_key, array_to_string(geaendert, ', ')
        USING ERRCODE = 'AK001',
              DETAIL = jsonb_build_object('recordKey', OLD.record_key, 'field', feld,
                                          'fields', to_jsonb(geaendert))::text;
    END IF;
  END IF;
  -- The deadline hangs on `_erstellt` — whoever moves it shortens it.
  IF NEW._erstellt IS DISTINCT FROM OLD._erstellt
     AND app.collection_in_pflicht(cfg, OLD._erstellt, alt_wert) THEN
    RAISE EXCEPTION 'record "%" is under a retention obligation — its creation time cannot change', OLD.record_key
      USING ERRCODE = 'AK002',
            DETAIL = jsonb_build_object('recordKey', OLD.record_key, 'fields', jsonb_build_array('_erstellt'))::text;
  END IF;
  RETURN NEW;
END $$;


COMMIT;
