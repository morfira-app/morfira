-- 234_nummer_beim_uebergang.sql
-- Auto value “assign only on transition” (demo finding A11, U26; ADR 0394).
--
-- The number sequence assigned the invoice number on creating the draft. In the architecture office the
-- numbers were therefore not in date order (R-002 … R-008 dated earlier than R-001), and every discarded
-- draft consumed a number. Now an auto field can carry `auto.assignOn = { field, values[] }`:
-- the number arises as soon as `field` takes one of the `values` — on creation as on a later
-- change. Without `assignOn` everything stays as it was.
--
-- Order of the BEFORE triggers (by name): `morfira_auto` runs before `morfira_schutz` — the
-- transition “Entwurf → gestellt” (draft → issued) assigns the number before the lock protection checks the new row.
-- A key field never gets `assignOn` (the schema check rejects it): `record_key` is needed on
-- creation.

BEGIN;

-- Is the transition reached? Without `assignOn` always (previous behavior on creation).
CREATE OR REPLACE FUNCTION app.collection_auto_faellig(auto jsonb, zeile jsonb)
RETURNS boolean LANGUAGE sql IMMUTABLE AS $$
  SELECT CASE
    WHEN jsonb_typeof(auto->'assignOn') IS DISTINCT FROM 'object' THEN true
    ELSE (zeile->>(auto->'assignOn'->>'field')) IS NOT NULL
         AND (auto->'assignOn'->'values') ? (zeile->>(auto->'assignOn'->>'field'))
  END
$$;

-- Trigger per collection with auto fields (arguments: app ID, collection). If a value is missing, it is
-- assigned — on creation, or with `assignOn` as soon as the transition is reached (also on a
-- change); for the key field also as `record_key`. An entered value advances the counter.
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
  mit_uebergang boolean;
BEGIN
  SELECT s.fields, s.key_field INTO felder, schluesselfeld
    FROM app.application_record_schema s
   WHERE s.app_id = p_app AND s.collection = p_collection;
  IF felder IS NULL THEN RETURN NEW; END IF;
  IF TG_OP = 'UPDATE' THEN alt := to_jsonb(OLD); END IF;
  FOR f IN SELECT value FROM jsonb_array_elements(felder) WHERE jsonb_typeof(value->'auto') = 'object' LOOP
    name := f->>'name';
    wert := zeile->>name;
    mit_uebergang := jsonb_typeof(f->'auto'->'assignOn') = 'object';
    IF wert IS NULL THEN
      IF (TG_OP = 'INSERT' OR mit_uebergang) AND app.collection_auto_faellig(f->'auto', zeile) THEN
        SELECT t INTO wert FROM app.collection_counter_take(p_app, p_collection, name, 1) t;
        neu := neu || jsonb_build_object(name, wert);
        IF TG_OP = 'INSERT' AND name = schluesselfeld THEN
          neu := neu || jsonb_build_object('record_key', wert);
        END IF;
      END IF;
    ELSIF TG_OP = 'INSERT' OR wert IS DISTINCT FROM alt->>name THEN
      PERFORM app.collection_counter_bump(p_app, p_collection, name, f->'auto', wert);
    END IF;
  END LOOP;
  IF neu <> '{}'::jsonb THEN NEW := jsonb_populate_record(NEW, neu); END IF;
  RETURN NEW;
END $$;

COMMIT;
