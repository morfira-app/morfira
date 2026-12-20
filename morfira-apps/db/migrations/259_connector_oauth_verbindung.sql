-- 259_connector_oauth_verbindung.sql
-- OAuth2 authorization code as the sign-in method of the HTTP connector (ADR 0442).
--
-- The sign-in method itself (`auth.kind = 'oauth2_user'`) lives in the JSONB `config` of the connector. What does not
-- belong in the configuration is here — because the configuration travels in the app bundle, and
-- a refresh token must never travel (ADR 0156/0174):
--
-- 1. `application_http_connector_oauth`: the **connection** of a connector with an account of the
--    remote system (E10: it belongs to the connector, not to a Morfira user). The refresh token
--    is stored encrypted (AES-256-GCM with `SECRETS_KEY`, the same key as the `db` secrets
--    store), plus who connected when and to which token address and client identifier the token
--    is bound — if an admin or agent changes the token address, the token never goes there.
--    `generation` counts every connect; a write with a stale generation (a refresh
--    that a disconnect overtook) changes nothing.
-- 2. `application_http_connector_oauth_state`: a connect in progress — the `state` only as a hash,
--    bound to connector and admin, valid ten minutes, redeemable once (`used_at`); the PKCE
--    verifier encrypted.
--
-- Both tables carry ciphertexts and belong on the block list of the reader role (like mig. 167,
-- `scripts/db/rollen.sql`). A connector that is deleted takes both with it.

BEGIN;

CREATE TABLE IF NOT EXISTS app.application_http_connector_oauth (
  connector_id        integer PRIMARY KEY
                        REFERENCES app.application_http_connector (id) ON DELETE CASCADE,
  generation          integer NOT NULL DEFAULT 1,
  refresh_ciphertext  text,
  token_url           text NOT NULL,
  client_id           text NOT NULL,
  granted_scope       text,
  account             jsonb NOT NULL DEFAULT '{"source":"none"}'::jsonb,
  connected_by        text NOT NULL,
  connected_at        timestamptz NOT NULL DEFAULT now(),
  refreshed_at        timestamptz,
  status              text NOT NULL DEFAULT 'connected'
                        CHECK (status IN ('connected', 'reconnect_required')),
  status_reason       text,
  status_at           timestamptz
);

CREATE TABLE IF NOT EXISTS app.application_http_connector_oauth_state (
  state_hash           text PRIMARY KEY,
  connector_id         integer NOT NULL
                         REFERENCES app.application_http_connector (id) ON DELETE CASCADE,
  username             text NOT NULL,
  verifier_ciphertext  text NOT NULL,
  redirect_uri         text NOT NULL,
  fingerprint          text NOT NULL,
  expires_at           timestamptz NOT NULL,
  used_at              timestamptz,
  created_at           timestamptz NOT NULL DEFAULT now()
);

CREATE INDEX IF NOT EXISTS application_http_connector_oauth_state_expires_idx
  ON app.application_http_connector_oauth_state (expires_at);

COMMENT ON TABLE app.application_http_connector_oauth IS
  'Verbindung eines HTTP-Connectors mit einem Konto der Gegenstelle (oauth2_user, ADR 0442): Erneuerungstoken verschlüsselt, wer/wann verbunden, gebundene Token-Adresse. Reist in keinem Bündel.';
COMMENT ON TABLE app.application_http_connector_oauth_state IS
  'Begonnenes Verbinden (ADR 0442): state als Hash, an Connector und Admin gebunden, 10 Minuten, einmal einlösbar; PKCE-Verifier verschlüsselt.';

-- Ciphertexts stay hidden from the reader role (pattern mig. 167; on an installation without separate
-- roles the step does nothing, the switchover sets it via scripts/db/rollen.sql).
DO $$
DECLARE t text;
BEGIN
  IF EXISTS (SELECT 1 FROM pg_roles WHERE rolname = 'app_reader') THEN
    FOREACH t IN ARRAY ARRAY['application_http_connector_oauth',
                             'application_http_connector_oauth_state']
    LOOP
      EXECUTE format('REVOKE ALL ON app.%I FROM app_reader', t);
    END LOOP;
  END IF;
END $$;

COMMIT;
