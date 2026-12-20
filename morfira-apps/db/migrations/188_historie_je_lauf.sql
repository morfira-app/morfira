-- 188 — History per AI run (ADR 0251).
--
-- The trigger history (ADR 0213) knows author and state afterward, but not the AI run. Without it
-- the data changes of a run can be neither bundled nor undone — “Änderungen
-- verwerfen” (discard changes) so far only reset the configuration.
--
-- Three columns:
--   run_id          — the AI run (`autarki.run`, set by every write path from the run context)
--   ruecknahme_von  — this entry is part of the undoing of that run (`autarki.ruecknahme`)
--   vorher          — the state BEFORE the change, **only in an AI run**. Without it the
--                     undo would depend on older history, and existing data lacks it: live, 837 of
--                     838 records had no entry (spike V5) — they would have been deleted instead of
--                     restored.
-- No foreign key on ai_run: the history survives the cleanup of the run logs.

BEGIN;

ALTER TABLE app.application_record_history
  ADD COLUMN IF NOT EXISTS run_id integer,
  ADD COLUMN IF NOT EXISTS ruecknahme_von integer,
  ADD COLUMN IF NOT EXISTS vorher jsonb;

-- Only by run, without app: via grants (ADR 0217) a run also writes into tables of foreign apps,
-- and the history carries the app of the table.
CREATE INDEX IF NOT EXISTS idx_application_record_history_run
  ON app.application_record_history (run_id, id) WHERE run_id IS NOT NULL;

COMMENT ON COLUMN app.application_record_history.run_id IS
  'KI-Lauf (ai_run.id), der die Änderung verantwortet (ADR 0251).';
COMMENT ON COLUMN app.application_record_history.ruecknahme_von IS
  'Eintrag stammt aus der Rücknahme dieses KI-Laufs (ADR 0251).';
COMMENT ON COLUMN app.application_record_history.vorher IS
  'Stand vor der Änderung — nur in einem KI-Lauf geschrieben (ADR 0251).';

-- Like mig. 170, extended by run, undo and state before. The triggers bind the function via
-- its name; CREATE OR REPLACE therefore takes effect on all existing collection tables.
CREATE OR REPLACE FUNCTION app.collection_protokoll()
RETURNS trigger LANGUAGE plpgsql SECURITY DEFINER SET search_path = pg_catalog, public AS $$
DECLARE
  zeile jsonb;
  schluessel text;
  text_neu text;
  lauf integer := nullif(current_setting('autarki.run', true), '')::integer;
  alt jsonb;
BEGIN
  IF TG_OP = 'DELETE' THEN
    schluessel := OLD.record_key;
  ELSE
    schluessel := NEW.record_key;
    zeile := jsonb_strip_nulls(to_jsonb(NEW) - 'record_key' - '_erstellt' - '_geaendert' - '_anonymisiert');
  END IF;
  -- Not stripped: an empty field belongs to the state that the undo restores.
  IF lauf IS NOT NULL AND TG_OP <> 'INSERT' THEN
    alt := to_jsonb(OLD) - 'record_key' - '_erstellt' - '_geaendert' - '_anonymisiert';
  END IF;

  INSERT INTO app.application_record_history
    (app_id, collection, record_key, action, data, changed_by, run_id, ruecknahme_von, vorher)
  VALUES (TG_ARGV[0]::int, TG_ARGV[1], schluessel,
          CASE TG_OP WHEN 'INSERT' THEN 'create' WHEN 'UPDATE' THEN 'update' ELSE 'delete' END,
          zeile, nullif(current_setting('autarki.user', true), ''), lauf,
          nullif(current_setting('autarki.ruecknahme', true), '')::integer, alt);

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

COMMIT;
