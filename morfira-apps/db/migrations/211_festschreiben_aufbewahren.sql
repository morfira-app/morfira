-- 211_festschreiben_aufbewahren.sql
-- Lock (“Festschreiben”), retention obligation, protected files, history and audit log append-only
-- (ADR 0320).
--
-- An invoice that can still be changed after sending or deleted before the deadline is no
-- receipt. So far every write path could do both: `delete_record`, console, action SQL, “Leeren” (empty),
-- foreign keys with “mitlöschen” (cascade delete), deleting an app, deletion concept. Like history (ADR 0213) and auto values
-- (ADR 0259), the protection therefore lives in the database — as a platform trigger that no inbox
-- bypasses and that stays denied to users (the DDL translator rejects own triggers).
--
-- Two rules per table, both in `application_record_schema.meta`:
--   lock      = { field, values[], editable?[] } — rows whose `field` carries one of the `values` are
--               locked: only `field` (within `values`) and the `editable` fields can still
--               change; deleting is not possible while a retention obligation runs (without an obligation never).
--   retention = { years } — rows stay until the end of the calendar year `year of creation + years`
--               (§ 147 para. 4 AO counts from the end of the calendar year). With `lock` the obligation applies
--               to locked rows (a draft is not yet a receipt), without it to every row.
-- The configuration travels along as an argument of the trigger — set by `collection_sync_schutz` after
-- every save of the schema.

BEGIN;

-- ── Building blocks ──────────────────────────────────────────────────────────

-- Today's date in the local time of the deadlines (the same as for auto values, ADR 0259).
CREATE OR REPLACE FUNCTION app.collection_schutz_heute()
RETURNS date LANGUAGE sql STABLE AS $$
  SELECT (now() AT TIME ZONE 'Europe/Berlin')::date
$$;

-- First day on which a row created at `erstellt` no longer has to be kept.
CREATE OR REPLACE FUNCTION app.collection_pflicht_ende(years int, erstellt timestamptz)
RETURNS date LANGUAGE sql STABLE AS $$
  SELECT make_date(extract(year FROM erstellt AT TIME ZONE 'Europe/Berlin')::int + years + 1, 1, 1)
$$;

-- Is a row locked? `wert` is the text of the lock field (`to_jsonb(row)->>field`).
CREATE OR REPLACE FUNCTION app.collection_gesperrt(cfg jsonb, wert text)
RETURNS boolean LANGUAGE sql IMMUTABLE AS $$
  SELECT cfg ? 'lock' AND wert IS NOT NULL AND (cfg->'lock'->'values') ? wert
$$;

-- Is a row under a retention obligation? With a lock rule only locked rows.
CREATE OR REPLACE FUNCTION app.collection_in_pflicht(cfg jsonb, erstellt timestamptz, wert text)
RETURNS boolean LANGUAGE sql STABLE AS $$
  SELECT cfg ? 'retention'
     AND (NOT cfg ? 'lock' OR app.collection_gesperrt(cfg, wert))
     AND app.collection_pflicht_ende((cfg->'retention'->>'years')::int, coalesce(erstellt, now()))
         > app.collection_schutz_heute()
$$;

-- Protected against `art`: 'loeschen' (row must not go) or 'aendern' (content must not
-- change — not even through structure: remove a field, change the type).
-- A locked row without an obligation stays forever; with an expired obligation it may go.
CREATE OR REPLACE FUNCTION app.collection_geschuetzt(cfg jsonb, erstellt timestamptz, wert text, art text)
RETURNS boolean LANGUAGE sql STABLE AS $$
  SELECT CASE art
    WHEN 'aendern' THEN app.collection_gesperrt(cfg, wert) OR app.collection_in_pflicht(cfg, erstellt, wert)
    ELSE (app.collection_gesperrt(cfg, wert) AND NOT cfg ? 'retention')
         OR app.collection_in_pflicht(cfg, erstellt, wert)
  END
$$;

-- The protection configuration from `meta` — NULL if the table has no rule.
CREATE OR REPLACE FUNCTION app.collection_schutz_cfg(meta jsonb)
RETURNS jsonb LANGUAGE sql IMMUTABLE AS $$
  SELECT nullif(
    jsonb_strip_nulls(jsonb_build_object(
      'lock', CASE WHEN jsonb_typeof(meta->'lock') = 'object' THEN meta->'lock' END,
      'retention', CASE WHEN jsonb_typeof(meta->'retention') = 'object' THEN meta->'retention' END)),
    '{}'::jsonb)
$$;

-- Number of protected rows of a table (for emptying, deleting table/app, changing structure).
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
  EXECUTE format('SELECT count(*) FROM %I.%I t WHERE app.collection_geschuetzt($1, t._erstellt, %s, $2)',
                 p_schema, p_collection, wert)
    INTO anzahl USING cfg, art;
  RETURN anzahl;
END $$;

-- ── The trigger per table ──────────────────────────────────────────────────────

-- BEFORE UPDATE OR DELETE, argument: the configuration (JSON). SECURITY DEFINER like the
-- log trigger: even the write role of an app (ADR 0216), which does not see the schema `app`,
-- must be able to call the building blocks above. Runs after `autarki_auto` and
-- `autarki_geaendert` (Postgres fires BEFORE triggers by name) — `_geaendert` is then already
-- set and does not count as a change. Error codes: AK001 locked, AK002 under retention obligation.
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

-- BEFORE TRUNCATE (per statement): an action query may empty a table — not with receipts.
CREATE OR REPLACE FUNCTION app.collection_schutz_leeren()
RETURNS trigger LANGUAGE plpgsql SECURITY DEFINER SET search_path = pg_catalog, public AS $$
DECLARE
  anzahl bigint := app.collection_geschuetzte_zeilen(TG_TABLE_SCHEMA, TG_TABLE_NAME, TG_ARGV[0]::jsonb, 'loeschen');
BEGIN
  IF anzahl > 0 THEN
    RAISE EXCEPTION 'table "%" holds % record(s) that must be kept — it cannot be emptied', TG_TABLE_NAME, anzahl
      USING ERRCODE = 'AK002', DETAIL = jsonb_build_object('records', anzahl)::text;
  END IF;
  RETURN NULL;
END $$;

-- Align triggers with the state of the schema (idempotent; called by the DDL service after every save).
CREATE OR REPLACE FUNCTION app.collection_sync_schutz(p_app int, p_schema text, p_collection text)
RETURNS void LANGUAGE plpgsql AS $$
DECLARE
  cfg jsonb;
BEGIN
  SELECT app.collection_schutz_cfg(s.meta) INTO cfg
    FROM app.application_record_schema s
   WHERE s.app_id = p_app AND s.collection = p_collection;
  EXECUTE format('DROP TRIGGER IF EXISTS autarki_schutz ON %I.%I', p_schema, p_collection);
  EXECUTE format('DROP TRIGGER IF EXISTS autarki_schutz_leeren ON %I.%I', p_schema, p_collection);
  IF cfg IS NULL THEN RETURN; END IF;
  EXECUTE format('CREATE TRIGGER autarki_schutz BEFORE UPDATE OR DELETE ON %I.%I
    FOR EACH ROW EXECUTE FUNCTION app.collection_schutz(%L)', p_schema, p_collection, cfg::text);
  EXECUTE format('CREATE TRIGGER autarki_schutz_leeren BEFORE TRUNCATE ON %I.%I
    FOR EACH STATEMENT EXECUTE FUNCTION app.collection_schutz_leeren(%L)', p_schema, p_collection, cfg::text);
END $$;

-- ── Protected files (L9) ───────────────────────────────────────────────────────

ALTER TABLE app.application_resource ADD COLUMN IF NOT EXISTS retain_until date;
COMMENT ON COLUMN app.application_resource.retain_until IS
  'Aufbewahren bis einschließlich (ADR 0320): vorher kein Löschen, kein Austausch der Bytes, kein Abruf ohne Anmeldung.';

CREATE OR REPLACE FUNCTION app.resource_schutz()
RETURNS trigger LANGUAGE plpgsql AS $$
BEGIN
  IF OLD.retain_until IS NULL OR OLD.retain_until < app.collection_schutz_heute() THEN
    RETURN CASE WHEN TG_OP = 'DELETE' THEN OLD ELSE NEW END;
  END IF;
  IF TG_OP = 'DELETE' THEN
    RAISE EXCEPTION 'file "%" must be kept until %', OLD.filename, OLD.retain_until
      USING ERRCODE = 'AK002',
            DETAIL = jsonb_build_object('resourceId', OLD.id, 'keepUntil', OLD.retain_until)::text;
  END IF;
  IF NEW.app_id IS DISTINCT FROM OLD.app_id OR NEW.stored_name IS DISTINCT FROM OLD.stored_name
     OR NEW.mime_type IS DISTINCT FROM OLD.mime_type OR NEW.size_bytes IS DISTINCT FROM OLD.size_bytes
     OR NEW.sha256 IS DISTINCT FROM OLD.sha256
     OR NEW.retain_until IS NULL OR NEW.retain_until < OLD.retain_until THEN
    RAISE EXCEPTION 'file "%" must be kept unchanged until %', OLD.filename, OLD.retain_until
      USING ERRCODE = 'AK002',
            DETAIL = jsonb_build_object('resourceId', OLD.id, 'keepUntil', OLD.retain_until)::text;
  END IF;
  RETURN NEW;
END $$;

DROP TRIGGER IF EXISTS autarki_ressource_schutz ON app.application_resource;
CREATE TRIGGER autarki_ressource_schutz BEFORE UPDATE OR DELETE ON app.application_resource
  FOR EACH ROW EXECUTE FUNCTION app.resource_schutz();

-- ── Delete app ─────────────────────────────────────────────────────────────────

-- What an app still has to keep: per table the protected rows, plus files. Empty = nothing.
-- SECURITY DEFINER: the runtime asks this before deleting; it need not read any table for it.
CREATE OR REPLACE FUNCTION app.app_aufbewahrung(p_app int)
RETURNS TABLE (collection text, records bigint)
LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path = pg_catalog, public AS $$
DECLARE
  r record;
  schema_name text;
  n bigint;
BEGIN
  SELECT a.db_schema INTO schema_name FROM app.application a WHERE a.id = p_app;
  IF schema_name IS NOT NULL THEN
    FOR r IN
      SELECT s.collection AS c, app.collection_schutz_cfg(s.meta) AS cfg
        FROM app.application_record_schema s
       WHERE s.app_id = p_app AND app.collection_schutz_cfg(s.meta) IS NOT NULL
    LOOP
      IF to_regclass(format('%I.%I', schema_name, r.c)) IS NULL THEN CONTINUE; END IF;
      n := app.collection_geschuetzte_zeilen(schema_name, r.c, r.cfg, 'loeschen');
      IF n > 0 THEN collection := r.c; records := n; RETURN NEXT; END IF;
    END LOOP;
  END IF;
  SELECT count(*) INTO n FROM app.application_resource x
   WHERE x.app_id = p_app AND x.retain_until >= app.collection_schutz_heute();
  IF n > 0 THEN collection := NULL; records := n; RETURN NEXT; END IF;
END $$;

-- The tables of an app go with `DROP SCHEMA` — no row trigger fires there. That is why the
-- app row itself checks; every path that deletes an app runs through here.
CREATE OR REPLACE FUNCTION app.application_schutz()
RETURNS trigger LANGUAGE plpgsql AS $$
DECLARE
  liste text;
BEGIN
  SELECT string_agg(coalesce(a.collection, 'files') || ': ' || a.records, ', ') INTO liste
    FROM app.app_aufbewahrung(OLD.id) a;
  IF liste IS NOT NULL THEN
    RAISE EXCEPTION 'app "%" still holds records or files that must be kept (%)', OLD.slug, liste
      USING ERRCODE = 'AK002', DETAIL = jsonb_build_object('appId', OLD.id)::text;
  END IF;
  RETURN OLD;
END $$;

DROP TRIGGER IF EXISTS autarki_app_schutz ON app.application;
CREATE TRIGGER autarki_app_schutz BEFORE DELETE ON app.application
  FOR EACH ROW EXECUTE FUNCTION app.application_schutz();

-- ── Lift — only the operator (scripts/aufbewahrung-aufheben.sh) ─────────────────
-- A demo or test app with protection could otherwise only be deleted after years. Lifting is therefore
-- not a button in the UI but an act on the server: with a reason, in the audit log, and only for
-- the owner role (the runtime may not call the function). Returns what was protected.
CREATE OR REPLACE FUNCTION app.aufbewahrung_aufheben(
  p_app int, p_grund text, p_wer text, p_collection text DEFAULT NULL)
RETURNS TABLE (collection text, records bigint) LANGUAGE plpgsql AS $$
DECLARE
  r record;
  schema_name text;
  dateien bigint;
BEGIN
  IF length(trim(coalesce(p_grund, ''))) < 10 THEN
    RAISE EXCEPTION 'a reason of at least 10 characters is required';
  END IF;
  SELECT a.db_schema INTO schema_name FROM app.application a WHERE a.id = p_app;
  IF NOT FOUND THEN RAISE EXCEPTION 'app % does not exist', p_app; END IF;
  RETURN QUERY SELECT a.collection, a.records FROM app.app_aufbewahrung(p_app) a
                WHERE p_collection IS NULL OR a.collection = p_collection;
  FOR r IN
    SELECT s.collection AS c FROM app.application_record_schema s
     WHERE s.app_id = p_app AND app.collection_schutz_cfg(s.meta) IS NOT NULL
       AND (p_collection IS NULL OR s.collection = p_collection)
  LOOP
    UPDATE app.application_record_schema s SET meta = s.meta - 'lock' - 'retention', updated_at = now()
     WHERE s.app_id = p_app AND s.collection = r.c;
    IF to_regclass(format('%I.%I', schema_name, r.c)) IS NOT NULL THEN
      PERFORM app.collection_sync_schutz(p_app, schema_name, r.c);
    END IF;
  END LOOP;
  dateien := 0;
  IF p_collection IS NULL THEN
    -- The trigger would not allow a shorter deadline — off for this one act, in the same transaction.
    ALTER TABLE app.application_resource DISABLE TRIGGER autarki_ressource_schutz;
    UPDATE app.application_resource x SET retain_until = NULL
     WHERE x.app_id = p_app AND x.retain_until IS NOT NULL;
    GET DIAGNOSTICS dateien = ROW_COUNT;
    ALTER TABLE app.application_resource ENABLE TRIGGER autarki_ressource_schutz;
  END IF;
  INSERT INTO app.audit_log (app_id, username, action, object_type, object_id, after)
  VALUES (p_app, p_wer, 'retention_release', 'application', coalesce(p_collection, p_app::text),
          jsonb_build_object('reason', p_grund, 'collection', p_collection, 'files', dateien));
END $$;

REVOKE ALL ON FUNCTION app.aufbewahrung_aufheben(int, text, text, text) FROM PUBLIC;
DO $$
BEGIN
  IF EXISTS (SELECT 1 FROM pg_roles WHERE rolname = 'app_rt') THEN
    REVOKE ALL ON FUNCTION app.aufbewahrung_aufheben(int, text, text, text) FROM app_rt;
  END IF;
  IF EXISTS (SELECT 1 FROM pg_roles WHERE rolname = 'app_reader') THEN
    REVOKE ALL ON FUNCTION app.aufbewahrung_aufheben(int, text, text, text) FROM app_reader;
  END IF;
END $$;

-- ── History and audit log append-only (L8) ──────────────────────────────────
-- The runtime role writes both only append-only; deleting happens only via the functions
-- below, which the deletion concept calls and which leave protected things standing. Foreign-key actions
-- (delete app → history gone, keep audit entries without app) run as the owner of the table
-- and do not need the runtime's permission.

-- Remove the history of the named records — only of rows that no longer exist or that are not
-- protected (the deletion concept never anonymizes or deletes protected things; this here records it).
CREATE OR REPLACE FUNCTION app.history_purge_records(p_app int, p_collection text, p_keys text[])
RETURNS bigint LANGUAGE plpgsql SECURITY DEFINER SET search_path = pg_catalog, public AS $$
DECLARE
  schema_name text;
  cfg jsonb;
  geschuetzt text[] := ARRAY[]::text[];
  anzahl bigint;
BEGIN
  SELECT a.db_schema, app.collection_schutz_cfg(s.meta) INTO schema_name, cfg
    FROM app.application a
    LEFT JOIN app.application_record_schema s ON s.app_id = a.id AND s.collection = p_collection
   WHERE a.id = p_app;
  IF cfg IS NOT NULL AND to_regclass(format('%I.%I', schema_name, p_collection)) IS NOT NULL THEN
    EXECUTE format('SELECT coalesce(array_agg(record_key), ARRAY[]::text[]) FROM %I.%I t
                     WHERE t.record_key = ANY($1) AND app.collection_geschuetzt($2, t._erstellt, %s, ''aendern'')',
                   schema_name, p_collection,
                   CASE WHEN cfg ? 'lock' THEN format('(to_jsonb(t) ->> %L)', cfg->'lock'->>'field') ELSE 'NULL::text' END)
      INTO geschuetzt USING p_keys, cfg;
  END IF;
  DELETE FROM app.application_record_history h
   WHERE h.app_id = p_app AND h.collection = p_collection
     AND h.record_key = ANY(p_keys) AND h.record_key <> ALL (geschuetzt);
  GET DIAGNOSTICS anzahl = ROW_COUNT;
  RETURN anzahl;
END $$;

-- History older than `p_cutoff` (system target `record_history`) — without that of protected rows.
CREATE OR REPLACE FUNCTION app.history_purge_before(p_cutoff timestamptz, p_limit int DEFAULT 500)
RETURNS bigint LANGUAGE plpgsql SECURITY DEFINER SET search_path = pg_catalog, public AS $$
DECLARE
  anzahl bigint;
BEGIN
  DELETE FROM app.application_record_history h
   WHERE h.id IN (
     SELECT x.id FROM app.application_record_history x
      WHERE x.changed_at < p_cutoff
        AND NOT EXISTS (
          SELECT 1 FROM app.application_record_schema s
           WHERE s.app_id = x.app_id AND s.collection = x.collection
             AND app.collection_schutz_cfg(s.meta) IS NOT NULL)
      LIMIT p_limit);
  GET DIAGNOSTICS anzahl = ROW_COUNT;
  -- Tables with a protection rule: row by row, only entries of records that are free.
  IF anzahl < p_limit THEN
    DECLARE
      r record;
      n bigint;
    BEGIN
      FOR r IN
        SELECT DISTINCT x.app_id, x.collection FROM app.application_record_history x
          JOIN app.application_record_schema s ON s.app_id = x.app_id AND s.collection = x.collection
         WHERE x.changed_at < p_cutoff AND app.collection_schutz_cfg(s.meta) IS NOT NULL
      LOOP
        n := app.history_purge_records(r.app_id, r.collection, ARRAY(
          SELECT DISTINCT x.record_key FROM app.application_record_history x
           WHERE x.app_id = r.app_id AND x.collection = r.collection AND x.changed_at < p_cutoff
           LIMIT p_limit - anzahl));
        anzahl := anzahl + n;
        EXIT WHEN anzahl >= p_limit;
      END LOOP;
    END;
  END IF;
  RETURN anzahl;
END $$;

-- Audit log older than `p_cutoff`; `p_action` narrows it down (system target `mcp_read_audit`).
CREATE OR REPLACE FUNCTION app.audit_log_purge_before(p_cutoff timestamptz, p_action text DEFAULT NULL,
                                                      p_limit int DEFAULT 500)
RETURNS bigint LANGUAGE plpgsql SECURITY DEFINER SET search_path = pg_catalog, public AS $$
DECLARE
  anzahl bigint;
BEGIN
  DELETE FROM app.audit_log a
   WHERE a.ctid IN (SELECT x.ctid FROM app.audit_log x
                     WHERE x.created_at < p_cutoff AND (p_action IS NULL OR x.action = p_action)
                     LIMIT p_limit);
  GET DIAGNOSTICS anzahl = ROW_COUNT;
  RETURN anzahl;
END $$;

DO $$
BEGIN
  IF EXISTS (SELECT 1 FROM pg_roles WHERE rolname = 'app_rt') THEN
    REVOKE UPDATE, DELETE, TRUNCATE ON app.application_record_history, app.audit_log FROM app_rt;
  END IF;
END $$;

COMMIT;
