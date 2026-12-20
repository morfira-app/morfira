-- 034_application_record.sql
-- Generic app record store: the missing “apps own their data” primitive.
-- Until now data_sources needed existing SQL tables — an app could not capture/maintain its own
-- working data without DB tables. This one generic, format-agnostic JSONB table
-- holds arbitrary app records: N collections per app (logical “tables”), N records per collection
-- with a natural `record_key`. Written exclusively through the action engine
-- (upsert_record/delete_record), read through the `record` data source. Follows the
-- table naming hierarchy (application_<child>).

CREATE TABLE IF NOT EXISTS app.application_record (
  id          SERIAL PRIMARY KEY,
  app_id      INTEGER NOT NULL REFERENCES app.application(id) ON DELETE CASCADE,
  collection  TEXT NOT NULL,            -- logical “table” within the app (e.g. 'contacts')
  record_key  TEXT NOT NULL,            -- natural key of the record (uuid if not assigned)
  data        JSONB NOT NULL DEFAULT '{}'::jsonb,
  created_at  TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  updated_at  TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  UNIQUE (app_id, collection, record_key)
);

CREATE INDEX IF NOT EXISTS idx_application_record_app_collection
  ON app.application_record(app_id, collection);

-- GIN index for filters over data->>'feld' in the record data source.
CREATE INDEX IF NOT EXISTS idx_application_record_data
  ON app.application_record USING GIN (data);
