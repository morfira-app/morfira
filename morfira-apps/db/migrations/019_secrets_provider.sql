-- 019_secrets_provider.sql
-- Secrets-Provider-Seam (G1, siehe GENERICITY_ROADMAP.md).
-- (1) DB-backed, encrypted-at-rest secrets per app — let an admin supply a secret at runtime
--     (via UI/API) without a redeploy, instead of only `process.env`.
-- (2) Generalize the connector's secret reference: `secret_env_key` (a bare env-var name) becomes
--     `secret_ref`, a scheme-prefixed reference (`env:KEY` | `db:KEY`). A bare value stays an env
--     reference, so existing rows keep working unchanged.

-- (1) Encrypted secret store (app-scoped, follows the table-name hierarchy).
CREATE TABLE IF NOT EXISTS app.application_secret (
  id         SERIAL PRIMARY KEY,
  app_id     INTEGER NOT NULL REFERENCES app.application(id) ON DELETE CASCADE,
  key        TEXT NOT NULL,
  ciphertext TEXT NOT NULL,            -- AES-256-GCM, base64(iv):base64(tag):base64(data)
  created_by TEXT,
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  UNIQUE (app_id, key)
);

CREATE INDEX IF NOT EXISTS idx_application_secret_app_id ON app.application_secret(app_id);

-- (2) Rename the connector secret reference column. Existing bare env-var names remain valid
--     `env`-references via the parser (no data migration needed).
ALTER TABLE app.application_connector RENAME COLUMN secret_env_key TO secret_ref;
