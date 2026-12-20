-- 130_ai_conversation_kind.sql
-- ADR 0101: the user assistant gets a conversation thread — and shares the table with the
-- admin assistant (ADR 0086). Without a distinction both would run into the same pot: an administrator
-- who builds an app in the morning and asks as a user at noon would find their build threads in the thread list
-- of the user panel — with diffs and checkpoints that have no business being there.
--
-- `kind` separates the two worlds in **one** table instead of creating a second: the shape is
-- identical (user, app, title, log), only the addition per reply differs
-- (`build` when building, `calls` as evidence when asking). The default keeps existing threads where
-- they belong.

BEGIN;

ALTER TABLE app.ai_conversation
  ADD COLUMN IF NOT EXISTS kind TEXT NOT NULL DEFAULT 'builder';  -- builder | assistant

-- Read access always runs via (user, kind, last used) — the thread list of a panel.
DROP INDEX IF EXISTS app.idx_ai_conversation_user;
CREATE INDEX IF NOT EXISTS idx_ai_conversation_user
  ON app.ai_conversation(username, kind, updated_at DESC);

COMMIT;
