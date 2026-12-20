-- 151_sitzungen_je_nutzer_widerrufen.sql
-- End all sessions of a user at once (ADR 0171).
--
-- Occasion: the denylist from migration 037 only knows individual tokens (`jti`), and the only way
-- in was the logout — that is, the user themselves. An admin could not take the running sessions away from a user whose
-- rights they had just withdrawn or whose device is lost; those
-- stayed valid until their natural expiry (default seven days). There is no list of all
-- issued tokens (the session JWT is stateless), so what is blocked here is not the
-- token but a **point in time per user**: every token of this user that was issued before
-- `revoked_before` (`iat`) counts as revoked. A new login afterwards
-- works again.
--
-- Flat cross-cutting table like `revoked_token` (no app parent). The process keeps the entries
-- in the cache (one backend process per instance), this table carries them across restarts. An entry
-- is superfluous as soon as `revoked_before` lies further back than the token lifetime — then every
-- token it could hit has expired anyway; the server then cleans it up itself.

CREATE TABLE IF NOT EXISTS app.revoked_user_session (
  username        TEXT PRIMARY KEY,
  revoked_before  TIMESTAMPTZ NOT NULL,
  revoked_by      TEXT NOT NULL,
  revoked_at      TIMESTAMPTZ NOT NULL DEFAULT NOW()
);
CREATE INDEX IF NOT EXISTS idx_revoked_user_session_before
  ON app.revoked_user_session(revoked_before);
