-- 187 — Meaning of a table (ADR 0245).
--
-- The meaning of a **field** (description, synonyms, value meanings, unit, confidentiality)
-- lives in the field itself, i.e. in `fields` — the schema stays the single truth about fields. For the
-- **table** there was no place: the row knows only `collection`, `fields`, `key_field`. `meta` now
-- carries `description` and `synonyms`; one object instead of two columns, because the meaning will
-- grow (metrics, terms — phase 4) and every new column would be a migration.

BEGIN;

ALTER TABLE app.application_record_schema
  ADD COLUMN IF NOT EXISTS meta jsonb NOT NULL DEFAULT '{}'::jsonb;

COMMENT ON COLUMN app.application_record_schema.meta IS
  'Bedeutung der Tabelle (ADR 0245): description, synonyms. Strukturell wirkungslos.';

COMMIT;
