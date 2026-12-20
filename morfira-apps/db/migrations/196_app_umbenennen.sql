-- 196_app_umbenennen.sql
-- Rename app: URL shortcut and database schema (ADR 0269).
--
-- Both were fixed after creation (ADR 0210, E2). Renaming carries along what holds the name
-- (configuration, SQL, roles, grants, stylesheets) — and records here what it did:
--
-- * An **old shortcut** sits in bookmarks, in links of other systems, in MCP calls and in the
--   suite's seed scripts, which find their bundle apps again by the shortcut. Via this mapping
--   the UI redirects an old shortcut to the new one, MCP resolves it, and a seed run finds the
--   app instead of importing it a second time. If another app later carries the old shortcut, that one applies.
-- * An **old schema** stays as history (audit, troubleshooting); an older backup
--   reads its schema name from itself.
--
-- With the app its mappings disappear (CASCADE like every app-scoped table).

BEGIN;

CREATE TABLE IF NOT EXISTS app.application_rename (
  id          bigserial PRIMARY KEY,
  app_id      integer NOT NULL REFERENCES app.application(id) ON DELETE CASCADE,
  kind        text NOT NULL CHECK (kind IN ('slug', 'db_schema')),
  old_name    text NOT NULL,
  new_name    text NOT NULL,
  renamed_by  text,
  renamed_at  timestamptz NOT NULL DEFAULT now()
);

CREATE INDEX IF NOT EXISTS application_rename_old_idx
  ON app.application_rename (kind, old_name, id DESC);

COMMIT;
