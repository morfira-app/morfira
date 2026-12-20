-- 262_connector_oauth_geheimnis_verweis_nachtragen.sql
-- OAuth2 authorization code on the connector (ADR 0442), addendum to mig. 261.
--
-- Mig. 261 records the reference to the client secret on connecting. A connection that arose before 261
-- has none — and afterward stood at “neu verbinden nötig (config_changed)” (reconnect needed) as soon as its
-- connector declares a reference. For it, what the configuration of the
-- connector now names counts as recorded: that is the statement “this is how it was on connecting” that comes closest. Only for
-- `oauth2_user` and only where no reference exists yet; can be run repeatedly.

BEGIN;

UPDATE app.application_http_connector_oauth o
   SET client_secret_ref = c.config->'auth'->>'clientSecretRef'
  FROM app.application_http_connector c
 WHERE c.id = o.connector_id
   AND o.client_secret_ref IS NULL
   AND c.config->'auth'->>'kind' = 'oauth2_user'
   AND c.config->'auth'->>'clientSecretRef' IS NOT NULL;

COMMIT;
