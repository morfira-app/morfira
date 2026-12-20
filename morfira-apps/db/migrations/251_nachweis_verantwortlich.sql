-- 251_nachweis_verantwortlich.sql
-- Who executed, who stands behind it (ADR 0420).
--
-- So far the evidence named only **who** wrote (`audit_log.username`, history `changed_by`). With
-- a human that is at the same time the one who stands behind it; with an assistant the human stood there and
-- the agent only via `run_id`; with an MCP account, a schedule job or a webhook there was
-- **nobody** who stands behind it. Two entries are added:
--
-- 1. `verantwortlich` (responsible): the **human** who stands behind the change — never `system` or an account.
-- 2. `ausfuehrend` (executing): the kind of executor (`mensch` · `bau-assistent` · `anwender-assistent` ·
--    `mcp` · `workflow` · `system`), so that “what did agents change?” can be answered without a join.
--
-- Both in `audit_log` **and** in `application_record_history` (spike V5: a webhook opens no
-- run, so the way via `run_id` was not enough). Plus the responsible person **recorded** on the
-- run (`ai_run`, `workflow_run`): evidence carries the state at the time of the act — if the
-- responsible person of an account changes later, that does not rewrite the past (E6 b).
--
-- The history gets the entries via **one** session setting `morfira.nachweis` (JSON),
-- set next to `morfira.user` on every write path (`nachweisSetzen`, `record-store` AUTHOR). No
-- CHECK condition on `ausfuehrend`: an unknown value would otherwise make the write fail
-- that the evidence is only meant to describe; the value list is held by the type `Ausfuehrend`. Existing data stays
-- empty — nothing is claimed retroactively.

BEGIN;

ALTER TABLE app.audit_log ADD COLUMN IF NOT EXISTS verantwortlich text;
ALTER TABLE app.audit_log ADD COLUMN IF NOT EXISTS ausfuehrend text;
ALTER TABLE app.application_record_history ADD COLUMN IF NOT EXISTS verantwortlich text;
ALTER TABLE app.application_record_history ADD COLUMN IF NOT EXISTS ausfuehrend text;
ALTER TABLE app.ai_run ADD COLUMN IF NOT EXISTS verantwortlich text;
ALTER TABLE app.workflow_run ADD COLUMN IF NOT EXISTS verantwortlich text;

COMMENT ON COLUMN app.audit_log.verantwortlich IS
  'Der Mensch, der für die Änderung einsteht (ADR 0420). Leer: kein Einstieg hat ihn gesetzt.';
COMMENT ON COLUMN app.audit_log.ausfuehrend IS
  'Art des Ausführenden: mensch, bau-assistent, anwender-assistent, mcp, workflow, system (ADR 0420).';
COMMENT ON COLUMN app.application_record_history.verantwortlich IS
  'Der Mensch, der für die Änderung einsteht (ADR 0420), aus morfira.nachweis.';
COMMENT ON COLUMN app.application_record_history.ausfuehrend IS
  'Art des Ausführenden (ADR 0420), aus morfira.nachweis.';
COMMENT ON COLUMN app.ai_run.verantwortlich IS
  'Verantwortlicher beim Start des Laufs, festgehalten (ADR 0420).';
COMMENT ON COLUMN app.workflow_run.verantwortlich IS
  'Verantwortlicher beim Start des Laufs, festgehalten; gilt auch nach dem Fortsetzen (ADR 0420).';

-- The log trigger from mig. 246, extended by the responsible person and kind. Otherwise unchanged.
CREATE OR REPLACE FUNCTION app.collection_protokoll()
 RETURNS trigger
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO 'pg_catalog', 'public'
AS $function$
DECLARE
  zeile jsonb;
  schluessel text;
  text_neu text;
  lauf integer := nullif(coalesce(nullif(current_setting('morfira.run', true), ''), current_setting('autarki.run', true)), '')::integer;
  workflow_lauf integer := nullif(current_setting('morfira.workflow_run', true), '')::integer;
  nachweis jsonb := nullif(current_setting('morfira.nachweis', true), '')::jsonb;
  alt jsonb;
BEGIN
  IF TG_OP = 'DELETE' THEN
    schluessel := OLD.record_key;
  ELSE
    schluessel := NEW.record_key;
    zeile := jsonb_strip_nulls(to_jsonb(NEW) - 'record_key' - '_erstellt' - '_geaendert' - '_anonymisiert');
  END IF;
  -- Not stripped: an empty field belongs to the state that the undo restores.
  -- A workflow run also records the state before: its log shows what it changed.
  IF (lauf IS NOT NULL OR workflow_lauf IS NOT NULL) AND TG_OP <> 'INSERT' THEN
    alt := to_jsonb(OLD) - 'record_key' - '_erstellt' - '_geaendert' - '_anonymisiert';
  END IF;

  INSERT INTO app.application_record_history
    (app_id, collection, record_key, action, data, changed_by, run_id, ruecknahme_von, vorher,
     workflow_run_id, verantwortlich, ausfuehrend)
  VALUES (TG_ARGV[0]::int, TG_ARGV[1], schluessel,
          CASE TG_OP WHEN 'INSERT' THEN 'create' WHEN 'UPDATE' THEN 'update' ELSE 'delete' END,
          zeile, nullif(coalesce(nullif(current_setting('morfira.user', true), ''), current_setting('autarki.user', true)), ''), lauf,
          nullif(coalesce(nullif(current_setting('morfira.ruecknahme', true), ''), current_setting('autarki.ruecknahme', true)), '')::integer, alt,
          workflow_lauf, nullif(nachweis->>'verantwortlich', ''), nullif(nachweis->>'ausfuehrend', ''));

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
END $function$;

COMMIT;
