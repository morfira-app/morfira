-- Security hardening: JWT revocation (logout/invalidation). The internal session JWT is
-- stateless; to revoke it before expiry (logout, lockout), the server keeps a
-- denylist of the revoked token IDs (jti). `requireAuth` rejects tokens whose jti
-- is listed. Flat cross-cutting table (like user_session/audit_log — no app parent).
-- The engine keeps the non-expired entries in the process cache (single tenant: one
-- backend process); this table persists them across restarts. expires_at = exp of the token,
-- so that expired entries can be cleaned up safely.

CREATE TABLE IF NOT EXISTS app.revoked_token (
  jti         TEXT PRIMARY KEY,
  expires_at  TIMESTAMPTZ NOT NULL,
  username    TEXT NOT NULL,
  revoked_at  TIMESTAMPTZ NOT NULL DEFAULT NOW()
);
CREATE INDEX IF NOT EXISTS idx_revoked_token_expires ON app.revoked_token(expires_at);
