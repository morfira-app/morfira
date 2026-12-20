-- A proposal can be corrected before it is approved (ADR 0597).
--
-- Since Core ADR-118 a proposal of an agent through the tools of its app waits for approval here,
-- not a second time in the Core. The correction that Phase 4 gave the Core's approvals (Core
-- ADR-116) therefore belongs here: the person changes a value, sees the new preview and approves
-- exactly that. What the agent proposed stays next to it.
ALTER TABLE app.aktion_vorlage
  ADD COLUMN IF NOT EXISTS params_vorgelegt jsonb,
  ADD COLUMN IF NOT EXISTS korrigiert_von text,
  ADD COLUMN IF NOT EXISTS korrigiert_am timestamptz;

COMMENT ON COLUMN app.aktion_vorlage.params_vorgelegt IS
  'Die Parameter, wie der Agent sie vorgelegt hat — nur nach einer Korrektur gesetzt (ADR 0597).';
COMMENT ON COLUMN app.aktion_vorlage.korrigiert_von IS
  'Wer die Parameter zuletzt korrigiert hat (ADR 0597).';
