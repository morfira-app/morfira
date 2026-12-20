BEGIN;

CREATE SCHEMA IF NOT EXISTS app;

-- Applications
CREATE TABLE IF NOT EXISTS app.application (
  id          SERIAL PRIMARY KEY,
  slug        VARCHAR(100) NOT NULL UNIQUE,
  name        VARCHAR(200) NOT NULL,
  meta        JSONB NOT NULL DEFAULT '{}',
  is_active   BOOLEAN NOT NULL DEFAULT true,
  created_at  TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

-- User sessions
CREATE TABLE IF NOT EXISTS app.user_session (
  id          UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  user_id     INTEGER NOT NULL,
  meta        JSONB NOT NULL DEFAULT '{}',
  expires_at  TIMESTAMPTZ NOT NULL,
  created_at  TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

-- Pages
CREATE TABLE IF NOT EXISTS app.page (
  id          SERIAL PRIMARY KEY,
  app_id      INTEGER NOT NULL REFERENCES app.application(id),
  slug        VARCHAR(200) NOT NULL,
  parent_id   INTEGER REFERENCES app.page(id),
  meta        JSONB NOT NULL DEFAULT '{}',
  is_active   BOOLEAN NOT NULL DEFAULT true,
  sort_order  INTEGER NOT NULL DEFAULT 0,
  created_at  TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  updated_at  TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  UNIQUE (app_id, slug)
);

-- Page elements
CREATE TABLE IF NOT EXISTS app.page_element (
  id            SERIAL PRIMARY KEY,
  app_id        INTEGER NOT NULL,
  page_id       INTEGER NOT NULL REFERENCES app.page(id) ON DELETE CASCADE,
  element_type  VARCHAR(50) NOT NULL,
  ref_name      VARCHAR(100),
  config        JSONB NOT NULL DEFAULT '{}',
  data_source   JSONB,
  sort_order    INTEGER NOT NULL DEFAULT 0,
  is_active     BOOLEAN NOT NULL DEFAULT true,
  created_at    TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  updated_at    TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  UNIQUE (page_id, ref_name)
);

-- Page layouts
CREATE TABLE IF NOT EXISTS app.page_layout (
  id          SERIAL PRIMARY KEY,
  app_id      INTEGER NOT NULL,
  page_id     INTEGER NOT NULL REFERENCES app.page(id) ON DELETE CASCADE,
  layout      JSONB NOT NULL DEFAULT '{}',
  breakpoint  VARCHAR(20) NOT NULL DEFAULT 'default',
  created_at  TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  updated_at  TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  UNIQUE (page_id, breakpoint)
);

-- Config schema (meta schema for editor)
CREATE TABLE IF NOT EXISTS app.config_schema (
  id          SERIAL PRIMARY KEY,
  scope       VARCHAR(100) NOT NULL,
  field_key   VARCHAR(100) NOT NULL,
  definition  JSONB NOT NULL DEFAULT '{}',
  sort_order  INTEGER NOT NULL DEFAULT 0,
  UNIQUE (scope, field_key)
);

-- UI rules
CREATE TABLE IF NOT EXISTS app.ui_rule (
  id          SERIAL PRIMARY KEY,
  app_id      INTEGER NOT NULL,
  page_id     INTEGER NOT NULL REFERENCES app.page(id) ON DELETE CASCADE,
  rule        JSONB NOT NULL,
  is_active   BOOLEAN NOT NULL DEFAULT true,
  sort_order  INTEGER NOT NULL DEFAULT 0
);

-- Page versions
CREATE TABLE IF NOT EXISTS app.page_version (
  id          SERIAL PRIMARY KEY,
  page_id     INTEGER NOT NULL REFERENCES app.page(id),
  version     INTEGER NOT NULL,
  snapshot    JSONB NOT NULL,
  diff        JSONB,
  created_by  TEXT NOT NULL,
  created_at  TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  comment     TEXT,
  UNIQUE (page_id, version)
);

-- Element templates
CREATE TABLE IF NOT EXISTS app.element_template (
  id            SERIAL PRIMARY KEY,
  app_id        INTEGER NOT NULL,
  name          VARCHAR(200) NOT NULL,
  description   TEXT,
  category      VARCHAR(50),
  template      JSONB NOT NULL,
  preview_image TEXT,
  is_shared     BOOLEAN DEFAULT false,
  created_by    TEXT NOT NULL,
  created_at    TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

-- Indexes
CREATE INDEX IF NOT EXISTS idx_page_meta          ON app.page USING GIN (meta);
CREATE INDEX IF NOT EXISTS idx_page_element_page  ON app.page_element(page_id);
CREATE INDEX IF NOT EXISTS idx_page_element_type  ON app.page_element(element_type);
CREATE INDEX IF NOT EXISTS idx_page_element_config ON app.page_element USING GIN (config);
CREATE INDEX IF NOT EXISTS idx_config_schema_scope ON app.config_schema(scope);
CREATE INDEX IF NOT EXISTS idx_page_version_page  ON app.page_version(page_id);
CREATE INDEX IF NOT EXISTS idx_user_session_expires ON app.user_session(expires_at);

COMMIT;
