-- 310_vorlage_lauf.sql
-- Approve proposals from the same run together (ADR 0569).
--
-- A run of the personal assistant often submits the same action several times (“remind about all
-- overdue invoices”). `core_lauf` records which run in the Core a proposal comes from —
-- from the header `X-Morfira-Run`, which the run sets, never from the model's arguments.

BEGIN;

ALTER TABLE app.aktion_vorlage ADD COLUMN IF NOT EXISTS core_lauf text;

CREATE INDEX IF NOT EXISTS idx_aktion_vorlage_lauf
  ON app.aktion_vorlage (app_id, action_id, core_lauf) WHERE stand = 'wartet' AND core_lauf IS NOT NULL;

COMMENT ON COLUMN app.aktion_vorlage.core_lauf IS
  'Lauf im Core, aus dem die Vorlage des Assistenten stammt (ADR 0569) — sonst NULL.';

COMMIT;
