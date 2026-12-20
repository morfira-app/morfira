-- Migration 152: webhook tokens only as a hash (ADR 0179).
--
-- Occasion: migration 012 stored the secret of an inbound webhook (`POST /api/hooks/:token`) in
-- plain text in `application_action.webhook_token`. `GET /api/admin/actions/:id` returned it on
-- every call, and every backup (`db.dump`) carried it along — whoever got hold of a backup
-- could trigger every action with a webhook from outside. The MCP accesses have done it right since
-- migration 106: show the plain text exactly once, only the SHA-256 hash is stored.
-- This pattern now applies here too.
--
-- Existing tokens are hashed **in** the migration: a sender who knows the address
-- keeps working unchanged (the server hashes the incoming token the same way,
-- `services/actions/webhook-token.ts`). Afterwards the plain-text column disappears along with its index.
--
-- Idempotent: the conversion only runs as long as the old column still exists; a second run
-- does not find it anymore and leaves everything alone. `sha256()` is built in since PostgreSQL 11
-- (no pgcrypto needed); `convert_to(…, 'UTF8')` corresponds to `update(token, 'utf8')` in Node.
BEGIN;

ALTER TABLE app.application_action
  ADD COLUMN IF NOT EXISTS webhook_token_hash TEXT;

DO $$
BEGIN
  IF EXISTS (
    SELECT 1 FROM information_schema.columns
    WHERE table_schema = 'app'
      AND table_name = 'application_action'
      AND column_name = 'webhook_token'
  ) THEN
    UPDATE app.application_action
       SET webhook_token_hash = encode(sha256(convert_to(webhook_token, 'UTF8')), 'hex')
     WHERE webhook_token IS NOT NULL
       AND webhook_token_hash IS NULL;

    DROP INDEX IF EXISTS app.application_action_webhook_token_key;
    ALTER TABLE app.application_action DROP COLUMN webhook_token;
  END IF;
END
$$;

-- Reception looks up exclusively via the hash; unique as the plain text was before (a token
-- belongs to exactly one action).
CREATE UNIQUE INDEX IF NOT EXISTS application_action_webhook_token_hash_key
  ON app.application_action (webhook_token_hash)
  WHERE webhook_token_hash IS NOT NULL;

COMMIT;
