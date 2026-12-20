-- 305_heute_text.sql
-- The worded text above the page “Heute” (Today) (ADR 0550).
--
-- A person's text applies to one **fingerprint** of their collection (and of the model): the same collection
-- does not ask the model again. `text` may be missing although the fingerprint is there — then the
-- check without a model rejected the text, and that is not retried on every visit either.

BEGIN;

ALTER TABLE app.heute_stand
  ADD COLUMN IF NOT EXISTS text         text,
  ADD COLUMN IF NOT EXISTS text_abdruck text;

COMMIT;
