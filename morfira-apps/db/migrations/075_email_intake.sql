-- Migration 075: email document intake (intake provider seam, ADR 0038)
-- One mailbox per app is polled; body + attachments land as application_resource and trigger
-- the existing OCR/vision workflow chain via the event bus (resource:uploaded / email:received)
-- (ADR 0033). Security guardrail as with the connectors: the DB holds ONLY connection
-- metadata — the password is resolved via secret_ref (secrets provider seam, G1), never stored
-- in plain text. Table name follows the hierarchy (application -> email_intake).
BEGIN;

CREATE TABLE IF NOT EXISTS app.application_email_intake (
  id           SERIAL PRIMARY KEY,
  app_id       INTEGER NOT NULL REFERENCES app.application(id) ON DELETE CASCADE,
  name         VARCHAR(100) NOT NULL,
  intake_type  VARCHAR(30) NOT NULL DEFAULT 'imap', -- seam dispatch key (registerIntakeProvider)
  config       JSONB NOT NULL DEFAULT '{}',         -- host, port, ssl, username, mailbox, search, mimeWhitelist, targetEvent, pollIntervalSeconds — NO secret
  secret_ref   TEXT,                                -- mailbox password as 'env:KEY' | 'db:KEY' (G1) — no plain text
  sync_state   JSONB NOT NULL DEFAULT '{}',         -- incremental state: { lastSeenUid, uidValidity }
  is_active    BOOLEAN NOT NULL DEFAULT true,
  created_by   TEXT,
  created_at   TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  updated_at   TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  UNIQUE (app_id, name)
);

CREATE INDEX IF NOT EXISTS idx_application_email_intake_app ON app.application_email_intake(app_id);

COMMIT;
