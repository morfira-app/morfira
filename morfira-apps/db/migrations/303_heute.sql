-- 303_heute.sql
-- The page “Heute” (Today) (ADR 0548).
--
-- Two things:
--
-- 1. **Up to where a person has seen “Neu” (New)** (`heute_stand`). One row per person. The marker moves
--    only when the person says so — never by merely opening the page: someone who reloads should not
--    lose what they have not read yet.
--
-- 2. **An index for “changed since T”** (gap P2). The history knew only the path to the single
--    record (`app_id, collection, record_key, changed_at`); the collector asks per app for everything
--    since a point in time.

BEGIN;

CREATE TABLE IF NOT EXISTS app.heute_stand (
  person       text PRIMARY KEY,
  gesehen_bis  timestamptz NOT NULL,
  geaendert_am timestamptz NOT NULL DEFAULT now()
);

CREATE INDEX IF NOT EXISTS idx_application_record_history_seit
  ON app.application_record_history (app_id, changed_at);

COMMIT;
