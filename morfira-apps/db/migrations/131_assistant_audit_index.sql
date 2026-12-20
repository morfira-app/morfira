-- 131_assistant_audit_index.sql
-- ADR 0102: the log of the user assistant lives in the existing `audit_log` — no second
-- table for the same thing. Two new queries do run across the existing index
-- (`app_id, created_at`): the daily budget counts per **user** across all apps, and the
-- admin evaluation filters per app for **one** action. Without an index both would grow with the
-- log and at some point slow down every assistant question.
--
-- Both indexes are **partial** — they cover only the assistant rows and leave the rest of the
-- audit log untouched.

BEGIN;

CREATE INDEX IF NOT EXISTS idx_audit_log_assistant_user
  ON app.audit_log (username, created_at DESC)
  WHERE action = 'assistant_query';

CREATE INDEX IF NOT EXISTS idx_audit_log_assistant_app
  ON app.audit_log (app_id, created_at DESC)
  WHERE action = 'assistant_query';

COMMIT;
