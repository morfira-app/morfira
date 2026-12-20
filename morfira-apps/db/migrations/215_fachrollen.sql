-- 215 — Roles per app (ADR 0329).
--
-- Until here every person had **one** level per app (`application_user_role.role` = viewer/editor/
-- admin). Now every app has **roles** with a name and a level; a person can have several, and
-- their level in the app is the highest of them.
--
-- - `app_role`: the roles of an app. Three of them are **base roles** (`builtin`), are named like their
--   level (`viewer`, `editor`, `admin`) and cannot be deleted; every app has them, every new one too
--   (trigger on `application`). Custom roles like `meister`/`geselle` are added with a freely chosen
--   level.
-- - `app_role_member`: who has which role — a person **or** a group (E9). Groups
--   are evaluated only in a phase of their own; the data model already carries them.
-- - `application_user_role` is from here on a **view**: the level per person and app, derived from
--   the roles. Every place that reads the level (`requireRole`, lists, push, search, assistant)
--   keeps reading it there — the rule “highest level wins” thus lives in one place. Writing
--   goes only via `app_role_member`.
--
-- Takeover: every previous assignment becomes a member of the base role of its level.

BEGIN;

CREATE TABLE IF NOT EXISTS app.app_role (
  id         SERIAL PRIMARY KEY,
  app_id     INTEGER NOT NULL REFERENCES app.application (id) ON DELETE CASCADE,
  name       VARCHAR(64) NOT NULL,
  label      VARCHAR(200),
  level      VARCHAR(20) NOT NULL,
  builtin    BOOLEAN NOT NULL DEFAULT false,
  created_by TEXT,
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  CONSTRAINT app_role_name_eindeutig UNIQUE (app_id, name),
  CONSTRAINT app_role_level CHECK (level IN ('viewer', 'editor', 'admin')),
  CONSTRAINT app_role_name_form CHECK (name ~ '^[a-z][a-z0-9_-]{0,63}$'),
  -- A base role is named like its level; a custom role may not carry one of these names.
  CONSTRAINT app_role_grundrolle CHECK (
    (builtin AND name = level) OR (NOT builtin AND name NOT IN ('viewer', 'editor', 'admin'))
  )
);

CREATE TABLE IF NOT EXISTS app.app_role_member (
  role_id    INTEGER NOT NULL REFERENCES app.app_role (id) ON DELETE CASCADE,
  kind       VARCHAR(10) NOT NULL DEFAULT 'person',
  principal  TEXT NOT NULL,
  granted_by TEXT,
  granted_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  PRIMARY KEY (role_id, kind, principal),
  CONSTRAINT app_role_member_kind CHECK (kind IN ('person', 'gruppe'))
);

CREATE INDEX IF NOT EXISTS app_role_member_principal ON app.app_role_member (kind, principal);

-- Base roles for every app — the existing ones here, new ones via the trigger.
INSERT INTO app.app_role (app_id, name, level, builtin, created_by)
SELECT a.id, s.level, s.level, true, 'migration-215'
  FROM app.application a
 CROSS JOIN (VALUES ('viewer'), ('editor'), ('admin')) AS s (level)
ON CONFLICT (app_id, name) DO NOTHING;

CREATE OR REPLACE FUNCTION app.app_role_grundrollen() RETURNS trigger
LANGUAGE plpgsql AS $$
BEGIN
  INSERT INTO app.app_role (app_id, name, level, builtin, created_by)
  VALUES (NEW.id, 'viewer', 'viewer', true, 'system'),
         (NEW.id, 'editor', 'editor', true, 'system'),
         (NEW.id, 'admin', 'admin', true, 'system')
  ON CONFLICT (app_id, name) DO NOTHING;
  RETURN NEW;
END $$;

DROP TRIGGER IF EXISTS application_grundrollen ON app.application;
CREATE TRIGGER application_grundrollen
  AFTER INSERT ON app.application
  FOR EACH ROW EXECUTE FUNCTION app.app_role_grundrollen();

-- Takeover of the previous assignments, then replace the table with the view. Only as long as
-- `application_user_role` is still a table — a second run finds the view and leaves it.
DO $$
BEGIN
  IF EXISTS (
    SELECT 1 FROM pg_class c JOIN pg_namespace n ON n.oid = c.relnamespace
     WHERE n.nspname = 'app' AND c.relname = 'application_user_role' AND c.relkind = 'r'
  ) THEN
    INSERT INTO app.app_role_member (role_id, kind, principal, granted_by, granted_at)
    SELECT r.id, 'person', u.username, u.granted_by, u.granted_at
      FROM app.application_user_role u
      JOIN app.app_role r ON r.app_id = u.app_id AND r.builtin AND r.name = u.role
    ON CONFLICT DO NOTHING;
    DROP TABLE app.application_user_role;
  END IF;
END $$;

-- The level per person and app: the highest of their roles. `role` keeps its name so that every
-- reading place stays unchanged.
CREATE OR REPLACE VIEW app.application_user_role AS
SELECT r.app_id,
       m.principal AS username,
       (ARRAY['viewer', 'editor', 'admin'])[
         MAX(CASE r.level WHEN 'viewer' THEN 1 WHEN 'editor' THEN 2 ELSE 3 END)
       ]::VARCHAR(20) AS role
  FROM app.app_role r
  JOIN app.app_role_member m ON m.role_id = r.id
 WHERE m.kind = 'person'
 GROUP BY r.app_id, m.principal;

COMMIT;
