-- 308_vorlage_ungewiss.sql
-- A proposal whose execution was interrupted is “ungewiss” (uncertain) (ADR 0564).
--
-- Until now an approved proposal stayed `in_ausfuehrung` forever if the process died between
-- start and end — without any hint. “Gescheitert” (failed) would be wrong: it invites a retry, and
-- a mail would then be sent twice. Now it becomes `ungewiss`, and whoever approved it checks
-- and notes whether it happened (`nachgeprueft_von`/`_am`; afterwards `freigegeben` or
-- `gescheitert`).

BEGIN;

ALTER TABLE app.aktion_vorlage DROP CONSTRAINT IF EXISTS aktion_vorlage_stand_check;
ALTER TABLE app.aktion_vorlage
  ADD CONSTRAINT aktion_vorlage_stand_check
  CHECK (stand IN ('wartet', 'in_ausfuehrung', 'ungewiss', 'freigegeben', 'gescheitert',
                   'abgelehnt', 'verfallen'));

ALTER TABLE app.aktion_vorlage
  ADD COLUMN IF NOT EXISTS nachgeprueft_von text,
  ADD COLUMN IF NOT EXISTS nachgeprueft_am  timestamptz;

CREATE INDEX IF NOT EXISTS idx_aktion_vorlage_offen_ausgang
  ON app.aktion_vorlage (app_id, entschieden_am) WHERE stand IN ('in_ausfuehrung', 'ungewiss');

COMMENT ON COLUMN app.aktion_vorlage.nachgeprueft_von IS
  'Wer den Ausgang einer ungewissen Vorlage vermerkt hat (ADR 0564) — sonst NULL.';

COMMIT;
