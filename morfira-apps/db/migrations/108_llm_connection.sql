-- Migration 108: LLM connections as data (instead of as process environment)
--
-- So far there was **exactly one** language model backend per deployment: `AI_PROVIDER` chose the driver,
-- and its credentials (`AI_OPENAI_BASE_URL`, `AI_OPENAI_API_KEY`, `ANTHROPIC_API_KEY`) were read by the
-- module at process start from `process.env`. Putting a second model next to it was impossible, and
-- even switching the first meant: change a file, restart the service. The UI could only choose the *model*,
-- never the *backend*.
--
-- An LLM connection is now a record, like a connector is one (ADR 0021/0039):
--   provider   — driver type from the `registerLlmProvider` registry (anthropic | openai-compatible)
--   config     — base URL, default model, extra headers, timeouts … NEVER a plain-text secret
--   secret_ref — the key as `env:KEY` | `db:KEY` via the secrets seam (G1, ADR 0022)
--   app_id     — NULL = global (all apps), otherwise the owning app (like mig. 107)
--
-- `slug` is the stable name of the connection **in the model identifier**: `@<slug>/<model>` selects model
-- AND backend in one string — the form in which every step, every element and every setting already carries a
-- model today. That is why it is unique instance-wide (not per app): the same
-- identifier must mean the same connection everywhere, otherwise the meaning of a stored
-- model name would depend on who happens to be reading it.
BEGIN;

CREATE TABLE IF NOT EXISTS app.llm_connection (
  id           SERIAL PRIMARY KEY,
  app_id       INTEGER REFERENCES app.application(id) ON DELETE CASCADE,  -- NULL = global
  name         VARCHAR(100) NOT NULL,
  slug         VARCHAR(60) NOT NULL,
  provider     VARCHAR(40) NOT NULL,
  config       JSONB NOT NULL DEFAULT '{}',
  secret_ref   TEXT,
  is_active    BOOLEAN NOT NULL DEFAULT true,
  created_by   TEXT,
  created_at   TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  updated_at   TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  UNIQUE (slug)
);

CREATE INDEX IF NOT EXISTS idx_llm_connection_app ON app.llm_connection(app_id);

COMMIT;
