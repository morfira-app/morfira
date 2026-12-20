-- 255_oauth.sql
-- Morfira as an OAuth authorization server for foreign agents (ADR 0426).
--
-- A client (Claude, ChatGPT, Claude Code …) no longer signs in with a fixed token but
-- via OAuth 2.1 with PKCE: a signed-in person consents, and from that **a personal
-- account** (ADR 0423) arises — the same boundary, the same evidence, the same oversight. OAuth is only a
-- more convenient way to it. That is why code and token hang on the account (`ON DELETE CASCADE`), and a
-- revoked account makes every token worthless without the token table having to know about it.
--
-- 1. `oauth_client`: who has registered — via a client ID metadata document (`cimd`, the
--    identifier is the HTTPS address of the document) or dynamically (`dcr`, RFC 7591, can be switched off).
--    A registration alone releases nothing.
-- 2. `oauth_code`: the authorization code, valid ten minutes, redeemable once (`used_at`), bound
--    to client, redirect address and PKCE challenge. Only the hash is stored here.
-- 3. `oauth_token`: access token (one hour) and refresh token (rotating, at most as long as
--    the account). Only hashes.
-- 4. `mcp_client.oauth_client_id`: from which consent a personal account arose.

BEGIN;

CREATE TABLE IF NOT EXISTS app.oauth_client (
  client_id      text PRIMARY KEY,
  art            text NOT NULL CHECK (art IN ('cimd', 'dcr')),
  client_name    text,
  redirect_uris  jsonb NOT NULL DEFAULT '[]'::jsonb,
  metadata       jsonb NOT NULL DEFAULT '{}'::jsonb,
  created_at     timestamptz NOT NULL DEFAULT now(),
  abgerufen_am   timestamptz,
  last_used_at   timestamptz
);

CREATE TABLE IF NOT EXISTS app.oauth_code (
  code_hash       text PRIMARY KEY,
  client_id       text NOT NULL REFERENCES app.oauth_client (client_id) ON DELETE CASCADE,
  zugang_id       integer NOT NULL REFERENCES app.mcp_client (id) ON DELETE CASCADE,
  redirect_uri    text NOT NULL,
  code_challenge  text NOT NULL,
  expires_at      timestamptz NOT NULL,
  used_at         timestamptz,
  created_at      timestamptz NOT NULL DEFAULT now()
);

CREATE TABLE IF NOT EXISTS app.oauth_token (
  token_hash   text PRIMARY KEY,
  art          text NOT NULL CHECK (art IN ('access', 'refresh')),
  zugang_id    integer NOT NULL REFERENCES app.mcp_client (id) ON DELETE CASCADE,
  client_id    text NOT NULL,
  expires_at   timestamptz NOT NULL,
  revoked_at   timestamptz,
  created_at   timestamptz NOT NULL DEFAULT now()
);

CREATE INDEX IF NOT EXISTS oauth_token_zugang_idx ON app.oauth_token (zugang_id);

ALTER TABLE app.mcp_client ADD COLUMN IF NOT EXISTS oauth_client_id text;

COMMENT ON TABLE app.oauth_client IS
  'OAuth-Clients fremder Agenten (ADR 0426): CIMD (Kennung = Adresse des Metadaten-Dokuments) oder DCR.';
COMMENT ON TABLE app.oauth_token IS
  'Zugriffs- (1 h) und Refresh-Token (rotierend) eines persönlichen Zugangs (ADR 0426). Nur Hashes.';
COMMENT ON COLUMN app.mcp_client.oauth_client_id IS
  'Persönlicher Zugang, der aus einer OAuth-Zustimmung entstand: der Client (ADR 0426).';

COMMIT;
