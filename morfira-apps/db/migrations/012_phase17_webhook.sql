-- Migration 012: Inbound webhook trigger for actions (phase 17)
-- An action can be triggered server-side via a secret token
-- (POST /api/hooks/:token → runAction). The token is unique across apps and
-- is generated/revoked by the admin per action — no secrets in code, no special path
-- (the export/I-O step types are plain action step registry entries, phase 8).
BEGIN;

ALTER TABLE app.application_action
  ADD COLUMN IF NOT EXISTS webhook_token TEXT;

CREATE UNIQUE INDEX IF NOT EXISTS application_action_webhook_token_key
  ON app.application_action (webhook_token)
  WHERE webhook_token IS NOT NULL;

COMMIT;
