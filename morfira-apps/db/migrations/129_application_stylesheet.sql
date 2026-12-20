-- 129_application_stylesheet.sql
-- ADR 0095: the pro door of the appearance — free CSS as a **stored, scoped,
-- approved artifact** instead of an input field.
--
-- Why a table and not a field: exactly the same question came up with the `js_transform` step,
-- and it is already answered there (migration 111, ADR 0068). A text field whose content takes effect
-- immediately has no point at which a human looks. An artifact has four: generate, inspect,
-- approve, revoke. CSS needs this no less than JavaScript — it can generate content
-- (`::before { content }`) and hide it (`display:none`), and so lie about data.
--
-- `compiled` sits next to `source` because the check runs **once on save** and not on
-- every page view: only the compiled, scoped result is delivered.
--
-- `source_hash` (SHA-256) travels into the audit entry of every approval. Without it it could not later be
-- proven WHICH version was delivered — for a file that determines the look of the whole
-- instance, the core of traceability.
--
-- `app_id IS NULL` means **instance stylesheet**; otherwise app-scoped. Follows the cascade rule:
-- app-scoped FKs on application(id) carry ON DELETE CASCADE.

BEGIN;

CREATE TABLE IF NOT EXISTS app.application_stylesheet (
  id           SERIAL PRIMARY KEY,
  app_id       INTEGER REFERENCES app.application(id) ON DELETE CASCADE,
  name         VARCHAR(100) NOT NULL,
  description  TEXT,
  source       TEXT NOT NULL,
  -- The scoped result. Only this ever leaves the server.
  compiled     TEXT NOT NULL,
  source_hash  TEXT NOT NULL,
  -- Saving is not approving: a new stylesheet is off to begin with.
  is_active    BOOLEAN NOT NULL DEFAULT false,
  created_at   TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  updated_at   TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  created_by   TEXT,
  updated_by   TEXT
);

-- One name per scope. `COALESCE`, because NULL does not collide with NULL in a UNIQUE index
-- and there would otherwise be any number of instance stylesheets of the same name.
CREATE UNIQUE INDEX IF NOT EXISTS idx_application_stylesheet_name
  ON app.application_stylesheet (COALESCE(app_id, 0), name);

CREATE INDEX IF NOT EXISTS idx_application_stylesheet_aktiv
  ON app.application_stylesheet (app_id) WHERE is_active;

COMMENT ON TABLE app.application_stylesheet IS
  'Freigegebene CSS-Artefakte je Instanz (app_id IS NULL) oder App (ADR 0095). Ausgeliefert wird nur `compiled`.';

-- Versions per the convention from G4 (`config-versioning.ts`): a save writes a
-- snapshot, so that “that looked different yesterday” stays answerable. Versions never travel in the
-- export bundle.
CREATE TABLE IF NOT EXISTS app.application_stylesheet_version (
  id            SERIAL PRIMARY KEY,
  stylesheet_id INTEGER NOT NULL REFERENCES app.application_stylesheet(id) ON DELETE CASCADE,
  version       INTEGER NOT NULL,
  config        JSONB NOT NULL,
  created_at    TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  created_by    TEXT,
  UNIQUE (stylesheet_id, version)
);

COMMIT;
