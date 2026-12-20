-- 326_assistent_fragt_immer.sql
-- Per app: the assistant asks before EVERY action (README limitation “the assistant of an app
-- executes simple actions immediately”, ADR 0615).
--
-- From the factory an action that only touches data runs at once, and only deleting and steps with
-- an outside effect need the human's confirmation (ADR 0251, `deriveActionRisk`). A business that
-- does not want an assistant, a build assistant or a foreign agent to change its data without being
-- asked switches this on: every action then counts as needing confirmation, and so does creating or
-- changing records directly. Nobody can loosen with it — it only tightens.

BEGIN;

ALTER TABLE app.application
  ADD COLUMN IF NOT EXISTS assistant_always_confirm BOOLEAN NOT NULL DEFAULT false;

COMMENT ON COLUMN app.application.assistant_always_confirm IS
  'Der Assistent fragt in dieser App vor jeder Aktion nach (ADR 0615); verschärft nur.';

COMMIT;
