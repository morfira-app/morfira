-- 038_application_record_schema.sql
-- Typed collection schema for the app record store (ADR 0030). Until now records were free-form
-- JSONB without field types, required fields or uniqueness — no data quality. This table holds
-- an optional field definition per collection: if one is stored, the write path
-- (upsert_record / file import) validates/coerces the fields, enforces required/unique and sets defaults. Without
-- a schema the collection stays free (backward compatible). Follows the table naming hierarchy
-- (application_record_schema describes the collections of application_record).

CREATE TABLE IF NOT EXISTS app.application_record_schema (
  id          SERIAL PRIMARY KEY,
  app_id      INTEGER NOT NULL REFERENCES app.application(id) ON DELETE CASCADE,
  collection  TEXT NOT NULL,            -- logical “table” (= application_record.collection)
  fields      JSONB NOT NULL DEFAULT '[]'::jsonb,  -- [{ name, type, required?, unique?, default?, options? }]
  key_field   TEXT,                     -- optional data field as natural record_key
  created_at  TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  updated_at  TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  UNIQUE (app_id, collection)
);

CREATE INDEX IF NOT EXISTS idx_application_record_schema_app
  ON app.application_record_schema(app_id);
