-- 261_connector_oauth_geheimnis_verweis.sql
-- OAuth2 authorization code on the connector, final round (ADR 0442; review finding N1).
--
-- Besides token and revocation address, the **reference** to the client secret is also recorded on connecting
-- (`${secret:…}`, never the value). Refresh and revocation send only the secret of this
-- reference to the recorded addresses; a changed reference means “neu verbinden” (connect anew). Before, the
-- secret came from the current declaration — whoever repointed the reference could have another secret of the
-- instance sent to the recorded address.

BEGIN;

ALTER TABLE app.application_http_connector_oauth ADD COLUMN IF NOT EXISTS client_secret_ref text;

COMMENT ON COLUMN app.application_http_connector_oauth.client_secret_ref IS
  'Beim Verbinden festgehaltener Verweis auf das Client-Geheimnis (ADR 0442) — nur der Verweis, nie der Wert.';

COMMIT;
