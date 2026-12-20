-- 191_auto_werte.sql
-- Auto values (ADR 0259): consecutive, optionally formatted numbers per
-- field of a collection — `fields[].auto = { kind: 'sequence', format?, reset?, start?, gapless? }`.
--
-- Assignment lives in the database (trigger `autarki_auto`), not in the record store: console and
-- action SQL write past the record store (ADR 0218/0238) and would otherwise have to number themselves —
-- the same consideration as for history and search (ADR 0213).
--
-- One counter per field and period. The trigger counts **in the writing transaction** (lock until
-- commit, a rollback gives the number back — gapless). For “eindeutig” (unique) the record store fetches
-- the number beforehand in a statement of its own, committed immediately (`collection_counter_take`); the
-- trigger then sees a value and only advances the counter, without locking.

BEGIN;

CREATE TABLE IF NOT EXISTS app.application_record_counter (
  app_id integer NOT NULL REFERENCES app.application(id) ON DELETE CASCADE,
  collection text NOT NULL,
  field text NOT NULL,
  -- '' (never reset), 'YYYY' (yearly), 'YYYY-MM' (monthly) — in local time Europe/Berlin
  period text NOT NULL DEFAULT '',
  value bigint NOT NULL,
  PRIMARY KEY (app_id, collection, field, period)
);

-- Local time of the period (E8). There is no general instance time zone.
CREATE OR REPLACE FUNCTION app.collection_auto_local(ts timestamptz)
RETURNS timestamp LANGUAGE sql STABLE AS $$
  SELECT ts AT TIME ZONE 'Europe/Berlin'
$$;

-- The period of a point in time: '' · 'YYYY' · 'YYYY-MM' (default: never reset).
CREATE OR REPLACE FUNCTION app.collection_auto_period(auto jsonb, ts timestamptz)
RETURNS text LANGUAGE sql STABLE AS $$
  SELECT CASE coalesce(auto->>'reset', 'never')
    WHEN 'yearly' THEN to_char(app.collection_auto_local(ts), 'YYYY')
    WHEN 'monthly' THEN to_char(app.collection_auto_local(ts), 'YYYY-MM')
    ELSE '' END
$$;

-- Number `n` in the format of the field. `{0…0}` = minimum digits (a longer number is never truncated).
CREATE OR REPLACE FUNCTION app.collection_auto_format(auto jsonb, n bigint, ts timestamptz)
RETURNS text LANGUAGE plpgsql STABLE AS $$
DECLARE
  f text := auto->>'format';
  lokal timestamp := app.collection_auto_local(ts);
  nullen text;
  zahl text := n::text;
BEGIN
  IF f IS NULL OR f = '' THEN RETURN zahl; END IF;
  f := replace(f, '{YYYY}', to_char(lokal, 'YYYY'));
  f := replace(f, '{YY}', to_char(lokal, 'YY'));
  f := replace(f, '{MM}', to_char(lokal, 'MM'));
  nullen := (regexp_match(f, '\{(0+)\}'))[1];
  IF nullen IS NULL THEN RETURN f || zahl; END IF;
  IF length(zahl) < length(nullen) THEN zahl := lpad(zahl, length(nullen), '0'); END IF;
  RETURN regexp_replace(f, '\{0+\}', zahl);
END $$;

-- Reverse: read period and number from a value — for entered values (advance the counter) and
-- for converting a field with existing data. If the value does not match the format, `n` is NULL.
CREATE OR REPLACE FUNCTION app.collection_auto_parse(auto jsonb, v text, OUT period text, OUT n bigint)
LANGUAGE plpgsql IMMUTABLE AS $$
DECLARE
  f text := auto->>'format';
  reset text := coalesce(auto->>'reset', 'never');
  muster text;
  token text;
  tokens text[] := ARRAY[]::text[];
  treffer text[];
  jahr text;
  monat text;
  i int;
BEGIN
  period := '';
  n := NULL;
  IF v IS NULL THEN RETURN; END IF;
  IF f IS NULL OR f = '' THEN
    IF v ~ '^[0-9]{1,18}(\.0+)?$' THEN n := split_part(v, '.', 1)::bigint; END IF;
    RETURN;
  END IF;
  FOR token IN SELECT (regexp_matches(f, '\{(YYYY|YY|MM|0+)\}', 'g'))[1] LOOP
    tokens := tokens || token;
  END LOOP;
  -- Escape literals, then insert the placeholders as groups (order = group index).
  muster := regexp_replace(f, '([.*+?^$()\[\]{}|\\])', '\\\1', 'g');
  muster := replace(muster, '\{YYYY\}', '([0-9]{4})');
  muster := replace(muster, '\{YY\}', '([0-9]{2})');
  muster := replace(muster, '\{MM\}', '([0-9]{2})');
  muster := regexp_replace(muster, '\\\{0+\\\}', '([0-9]{1,18})');
  treffer := regexp_match(v, '^' || muster || '$');
  IF treffer IS NULL THEN RETURN; END IF;
  FOR i IN 1 .. array_length(tokens, 1) LOOP
    CASE
      WHEN tokens[i] = 'YYYY' THEN jahr := treffer[i];
      WHEN tokens[i] = 'YY' THEN jahr := coalesce(jahr, '20' || treffer[i]);
      WHEN tokens[i] = 'MM' THEN monat := treffer[i];
      ELSE n := treffer[i]::bigint;
    END CASE;
  END LOOP;
  IF reset = 'yearly' THEN period := coalesce(jahr, '');
  ELSIF reset = 'monthly' THEN period := coalesce(jahr, '') || '-' || coalesce(monat, '');
  END IF;
END $$;

-- The auto specification of a field (NULL if it has none).
CREATE OR REPLACE FUNCTION app.collection_auto_of(p_app int, p_collection text, p_field text)
RETURNS jsonb LANGUAGE sql STABLE SECURITY DEFINER SET search_path = pg_catalog, public AS $$
  SELECT f->'auto'
    FROM app.application_record_schema s, jsonb_array_elements(s.fields) f
   WHERE s.app_id = p_app AND s.collection = p_collection AND f->>'name' = p_field
     AND jsonb_typeof(f->'auto') = 'object'
$$;

-- Draw `p_count` numbers, formatted. In the caller's transaction: the counter's row stays
-- locked until commit — “eindeutig” (unique) therefore calls this outside its write transaction.
CREATE OR REPLACE FUNCTION app.collection_counter_take(
  p_app int, p_collection text, p_field text, p_count int DEFAULT 1)
RETURNS SETOF text LANGUAGE plpgsql SECURITY DEFINER SET search_path = pg_catalog, public AS $$
DECLARE
  auto jsonb := app.collection_auto_of(p_app, p_collection, p_field);
  ts timestamptz := clock_timestamp();
  zeitraum text;
  start bigint;
  zuletzt bigint;
BEGIN
  IF auto IS NULL THEN
    RAISE EXCEPTION 'Feld "%" der Tabelle "%" vergibt keine Werte automatisch', p_field, p_collection;
  END IF;
  IF p_count < 1 THEN RETURN; END IF;
  zeitraum := app.collection_auto_period(auto, ts);
  start := greatest(coalesce((auto->>'start')::bigint, 1), 1);
  INSERT INTO app.application_record_counter AS c (app_id, collection, field, period, value)
  VALUES (p_app, p_collection, p_field, zeitraum, start - 1 + p_count)
  ON CONFLICT (app_id, collection, field, period)
    DO UPDATE SET value = greatest(c.value, start - 1) + p_count
  RETURNING c.value INTO zuletzt;
  RETURN QUERY
    SELECT app.collection_auto_format(auto, g, ts) FROM generate_series(zuletzt - p_count + 1, zuletzt) g;
END $$;

-- Advance for an entered value: the counter afterward stands at least at it. Locks only if it
-- really has to rise — a value drawn beforehand (“eindeutig”) is never above.
CREATE OR REPLACE FUNCTION app.collection_counter_bump(
  p_app int, p_collection text, p_field text, p_auto jsonb, p_value text)
RETURNS void LANGUAGE plpgsql SECURITY DEFINER SET search_path = pg_catalog, public AS $$
DECLARE
  gelesen record;
  aktuell bigint;
BEGIN
  SELECT * INTO gelesen FROM app.collection_auto_parse(p_auto, p_value);
  IF gelesen.n IS NULL THEN RETURN; END IF;
  SELECT value INTO aktuell FROM app.application_record_counter
   WHERE app_id = p_app AND collection = p_collection AND field = p_field AND period = gelesen.period;
  IF aktuell IS NOT NULL AND aktuell >= gelesen.n THEN RETURN; END IF;
  INSERT INTO app.application_record_counter AS c (app_id, collection, field, period, value)
  VALUES (p_app, p_collection, p_field, gelesen.period, gelesen.n)
  ON CONFLICT (app_id, collection, field, period)
    DO UPDATE SET value = greatest(c.value, EXCLUDED.value);
END $$;

-- Trigger per collection with auto fields (arguments: app ID, collection). If a value is missing on creation,
-- it is assigned — for the key field also as `record_key`; an entered one advances the counter.
CREATE OR REPLACE FUNCTION app.collection_auto()
RETURNS trigger LANGUAGE plpgsql SECURITY DEFINER SET search_path = pg_catalog, public AS $$
DECLARE
  p_app int := TG_ARGV[0]::int;
  p_collection text := TG_ARGV[1];
  schluesselfeld text;
  felder jsonb;
  f jsonb;
  name text;
  wert text;
  neu jsonb := '{}'::jsonb;
  zeile jsonb := to_jsonb(NEW);
  alt jsonb;
BEGIN
  SELECT s.fields, s.key_field INTO felder, schluesselfeld
    FROM app.application_record_schema s
   WHERE s.app_id = p_app AND s.collection = p_collection;
  IF felder IS NULL THEN RETURN NEW; END IF;
  IF TG_OP = 'UPDATE' THEN alt := to_jsonb(OLD); END IF;
  FOR f IN SELECT value FROM jsonb_array_elements(felder) WHERE jsonb_typeof(value->'auto') = 'object' LOOP
    name := f->>'name';
    wert := zeile->>name;
    IF wert IS NULL THEN
      IF TG_OP = 'INSERT' THEN
        SELECT t INTO wert FROM app.collection_counter_take(p_app, p_collection, name, 1) t;
        neu := neu || jsonb_build_object(name, wert);
        IF name = schluesselfeld THEN neu := neu || jsonb_build_object('record_key', wert); END IF;
      END IF;
    ELSIF TG_OP = 'INSERT' OR wert IS DISTINCT FROM alt->>name THEN
      PERFORM app.collection_counter_bump(p_app, p_collection, name, f->'auto', wert);
    END IF;
  END LOOP;
  IF neu <> '{}'::jsonb THEN NEW := jsonb_populate_record(NEW, neu); END IF;
  RETURN NEW;
END $$;

-- Align the trigger with the state of the schema and advance counters from the existing data (switching
-- a field with values). Counters of removed auto fields are dropped. Idempotent; called by the DDL service.
CREATE OR REPLACE FUNCTION app.collection_sync_auto(p_app int, p_schema text, p_collection text)
RETURNS void LANGUAGE plpgsql AS $$
DECLARE
  f jsonb;
  hat boolean := false;
BEGIN
  FOR f IN
    SELECT value FROM app.application_record_schema s, jsonb_array_elements(s.fields)
     WHERE s.app_id = p_app AND s.collection = p_collection AND jsonb_typeof(value->'auto') = 'object'
  LOOP
    hat := true;
    EXECUTE format(
      'INSERT INTO app.application_record_counter AS c (app_id, collection, field, period, value)
       SELECT $1, $2, $3, p.period, max(p.n)
         FROM %I.%I t, LATERAL app.collection_auto_parse($4, t.%I::text) p
        WHERE p.n IS NOT NULL
        GROUP BY p.period
       ON CONFLICT (app_id, collection, field, period)
         DO UPDATE SET value = greatest(c.value, EXCLUDED.value)',
      p_schema, p_collection, f->>'name')
      USING p_app, p_collection, f->>'name', f->'auto';
  END LOOP;
  DELETE FROM app.application_record_counter c
   WHERE c.app_id = p_app AND c.collection = p_collection
     AND app.collection_auto_of(p_app, p_collection, c.field) IS NULL;
  EXECUTE format('DROP TRIGGER IF EXISTS autarki_auto ON %I.%I', p_schema, p_collection);
  IF hat THEN
    EXECUTE format('CREATE TRIGGER autarki_auto BEFORE INSERT OR UPDATE ON %I.%I
      FOR EACH ROW EXECUTE FUNCTION app.collection_auto(%L, %L)', p_schema, p_collection, p_app, p_collection);
  END IF;
END $$;

-- Fill empty values of a field that has just become automatic, in creation order — the existing data
-- gets numbers instead of staying empty (and a required field can only become NOT NULL afterward).
-- `record_key` stays untouched: references of other rows point to it. Returns the count.
CREATE OR REPLACE FUNCTION app.collection_auto_backfill(
  p_app int, p_schema text, p_collection text, p_field text)
RETURNS int LANGUAGE plpgsql AS $$
DECLARE
  anzahl int;
  typ text;
BEGIN
  SELECT app.collection_column_type(f->>'type') INTO typ
    FROM app.application_record_schema s, jsonb_array_elements(s.fields) f
   WHERE s.app_id = p_app AND s.collection = p_collection AND f->>'name' = p_field;
  IF typ IS NULL THEN RETURN 0; END IF;
  EXECUTE format('SELECT count(*) FROM %I.%I WHERE %I IS NULL', p_schema, p_collection, p_field)
    INTO anzahl;
  IF anzahl = 0 THEN RETURN 0; END IF;
  EXECUTE format(
    'WITH offen AS (
       SELECT record_key, row_number() OVER (ORDER BY _erstellt, record_key) AS nr
         FROM %1$I.%2$I WHERE %3$I IS NULL),
     werte AS (
       SELECT wert, nr FROM app.collection_counter_take($1, $2, $3, $4) WITH ORDINALITY AS w(wert, nr))
     UPDATE %1$I.%2$I t SET %3$I = werte.wert::%4$s
       FROM offen JOIN werte USING (nr)
      WHERE t.record_key = offen.record_key',
    p_schema, p_collection, p_field, typ)
    USING p_app, p_collection, p_field, anzahl;
  RETURN anzahl;
END $$;

COMMIT;
