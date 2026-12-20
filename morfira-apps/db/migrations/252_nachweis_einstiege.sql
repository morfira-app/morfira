-- 252_nachweis_einstiege.sql
-- Who stands behind it, at the entry points without a signed-in human (ADR 0420 part 2).
--
-- Part 1 (mig. 251) wrote the responsible person to where a human acts signed in. An
-- MCP account, a workflow by event or schedule and a webhook had nobody. Now:
--
-- 1. `mcp_client.verantwortlich` (E7): the human who stands behind a foreign agent. Mandatory
--    for every **active** account — the CHECK condition applies to new and changed rows
--    (`NOT VALID`): existing accounts without a named person stay as they are, but cannot be
--    activated without naming one.
-- 2. `workflow.verantwortlich`, `application_action.verantwortlich` (E8): who last saved
--    or activated. Whoever arms a workflow stands behind its behavior — even at
--    three in the morning.
-- 3. `workflow_run.ausgeloest_durch` (E8 c): on event start the responsible person of the trigger.
--    They are **not** accountable for the run (the workflow's responsible person is), but without them
--    “why did this run?” could not be answered.

BEGIN;

ALTER TABLE app.mcp_client ADD COLUMN IF NOT EXISTS verantwortlich text;
ALTER TABLE app.workflow ADD COLUMN IF NOT EXISTS verantwortlich text;
ALTER TABLE app.application_action ADD COLUMN IF NOT EXISTS verantwortlich text;
ALTER TABLE app.workflow_run ADD COLUMN IF NOT EXISTS ausgeloest_durch text;

DO $$
BEGIN
  IF NOT EXISTS (
    SELECT 1 FROM pg_constraint WHERE conname = 'mcp_client_aktiv_braucht_verantwortlichen'
  ) THEN
    ALTER TABLE app.mcp_client ADD CONSTRAINT mcp_client_aktiv_braucht_verantwortlichen
      CHECK (NOT is_active OR revoked_at IS NOT NULL OR verantwortlich IS NOT NULL) NOT VALID;
  END IF;
END $$;

COMMENT ON COLUMN app.mcp_client.verantwortlich IS
  'Der Mensch, der für diesen Zugang einsteht (ADR 0420, E7). Pflicht für aktive Zugänge.';
COMMENT ON COLUMN app.workflow.verantwortlich IS
  'Wer zuletzt gespeichert oder aktiviert hat — verantwortet Läufe nach Ereignis und Zeitplan (ADR 0420, E8).';
COMMENT ON COLUMN app.application_action.verantwortlich IS
  'Wer zuletzt gespeichert oder aktiviert hat — verantwortet Läufe über den Webhook (ADR 0420, E8).';
COMMENT ON COLUMN app.workflow_run.ausgeloest_durch IS
  'Beim Ereignis-Start: Verantwortlicher des Auslösers. Verantwortet den Lauf nicht (ADR 0420, E8 c).';

COMMIT;
