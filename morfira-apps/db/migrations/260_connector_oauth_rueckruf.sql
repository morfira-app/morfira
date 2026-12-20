-- 260_connector_oauth_rueckruf.sql
-- OAuth2 authorization code on the connector, correction round (ADR 0442; review findings H1, M1).
--
-- 1. `application_http_connector_oauth.revocation_url` / `.issuer`: revocation address and expected
--    issuer are resolved **on connecting** and recorded. Refresh token and
--    client secret go only to addresses that were recorded on connecting — a revocation address
--    changed later applies only after connecting anew (finding H1: “Trennen” (disconnect) sent both
--    to the address of the current configuration).
-- 2. `application_http_connector_oauth_rueckruf`: a random key per connector for the
--    callback address `<origin>/oauth/connector-callback/<key>` (finding M1, mix-up of two
--    providers). It is not in the configuration and travels in no bundle — otherwise an
--    imported connector would bring along the key of another. Restoring an app version carries it
--    to the newly created connector of the same name (`app-transfer.ts`).

BEGIN;

ALTER TABLE app.application_http_connector_oauth ADD COLUMN IF NOT EXISTS revocation_url text;
ALTER TABLE app.application_http_connector_oauth ADD COLUMN IF NOT EXISTS issuer text;

CREATE TABLE IF NOT EXISTS app.application_http_connector_oauth_rueckruf (
  connector_id  integer PRIMARY KEY
                  REFERENCES app.application_http_connector (id) ON DELETE CASCADE,
  schluessel    text NOT NULL UNIQUE,
  created_at    timestamptz NOT NULL DEFAULT now()
);

COMMENT ON TABLE app.application_http_connector_oauth_rueckruf IS
  'Schlüssel der Rückruf-Adresse je Connector (ADR 0442): /oauth/connector-callback/<schluessel>. Reist in keinem Bündel.';
COMMENT ON COLUMN app.application_http_connector_oauth.revocation_url IS
  'Beim Verbinden aufgelöste Widerrufs-Adresse (ADR 0442) — nur dorthin wird widerrufen.';

-- The key is no secret in the narrow sense (it is at the provider), but nothing for
-- authored SQL: block list of the reader role like the other tables of the connection (mig. 259).
DO $$
BEGIN
  IF EXISTS (SELECT 1 FROM pg_roles WHERE rolname = 'app_reader') THEN
    REVOKE ALL ON app.application_http_connector_oauth_rueckruf FROM app_reader;
  END IF;
END $$;

COMMIT;
