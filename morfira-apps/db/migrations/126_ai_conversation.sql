-- 126_ai_conversation.sql
-- ADR 0086: conversation persistence of the admin assistant (decision E2:
-- server-side, per admin). So far the chat history lived only in React state — a tab reload
-- threw away a running diagnosis or build thread completely, and the client sent the full
-- history with every turn (hard Zod cap at 50 messages).
--
-- One row = one conversation thread of one admin about one app (app_id NULL = app-free chat,
-- e.g. the skill generator). `messages` is the JSONB log [{ role, content, build? }] —
-- `build` carries diff/checkpoint/open points/usage per assistant reply, so that even after
-- a reload the “Änderungen verwerfen” (discard changes) button hangs on the right checkpoint. When appending, the server caps
-- at the last 200 entries (service `services/ai/conversations.ts`).
--
-- No team access: read/deleted exclusively via (id, username) — the thread
-- belongs to the admin who conducted it.

CREATE TABLE app.ai_conversation (
  id          SERIAL PRIMARY KEY,
  app_id      INTEGER REFERENCES app.application(id) ON DELETE CASCADE,
  username    TEXT NOT NULL,
  title       TEXT NOT NULL DEFAULT '',
  messages    JSONB NOT NULL DEFAULT '[]',
  created_at  TIMESTAMPTZ NOT NULL DEFAULT now(),
  updated_at  TIMESTAMPTZ NOT NULL DEFAULT now()
);

CREATE INDEX idx_ai_conversation_user
  ON app.ai_conversation(username, updated_at DESC);
