-- 020_resource_storage.sql
-- Server-side file/image storage per app (R5).
-- So far `file-upload` is purely client-side (DataURL) and `image` allows only http(s)/data: URLs —
-- there is no hosted storage (report logos, element images, attachments). This table holds only the
-- metadata; the bytes live in the file system under `RESOURCES_DIR` (env, app-scoped subfolders).
-- Follows the table naming hierarchy (application_<child>).

CREATE TABLE IF NOT EXISTS app.application_resource (
  id           SERIAL PRIMARY KEY,
  app_id       INTEGER NOT NULL REFERENCES app.application(id) ON DELETE CASCADE,
  filename     TEXT NOT NULL,            -- original (display) filename
  stored_name  TEXT NOT NULL,           -- on-disk name (uuid + ext) — no path traversal
  mime_type    TEXT NOT NULL,
  size_bytes   INTEGER NOT NULL,
  created_by   TEXT,
  created_at   TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  UNIQUE (app_id, stored_name)
);

CREATE INDEX IF NOT EXISTS idx_application_resource_app_id ON app.application_resource(app_id);
