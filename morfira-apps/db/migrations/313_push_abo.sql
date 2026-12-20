-- 313_push_abo.sql
-- Web push subscriptions per device (ADR 0576; prototype behind the switch `push.erlaubt`,
-- off by default).
--
-- A device on which a person has turned push on is one row: the endpoint at the push service
-- of the browser vendor and the device's two keys, with which every message is encrypted end to end
-- (RFC 8291). The endpoint is a capability address — whoever knows it can write to the
-- device but read nothing; it still should be shown to nobody else.
--
-- `geraet` is a label for the person (“Chrome on Android”), shortened from the user agent.
-- If the push service answers 404/410, the subscription has expired and the row is deleted.

BEGIN;

CREATE TABLE IF NOT EXISTS app.push_abo (
  id             bigserial PRIMARY KEY,
  person         text NOT NULL,
  endpoint       text NOT NULL UNIQUE CHECK (length(endpoint) BETWEEN 10 AND 2000),
  p256dh         text NOT NULL CHECK (length(p256dh) BETWEEN 80 AND 100),
  auth           text NOT NULL CHECK (length(auth) BETWEEN 16 AND 32),
  geraet         text CHECK (geraet IS NULL OR length(geraet) <= 120),
  angelegt_am    timestamptz NOT NULL DEFAULT now(),
  zuletzt_ok_am  timestamptz,
  letzter_fehler text CHECK (letzter_fehler IS NULL OR length(letzter_fehler) <= 300)
);

CREATE INDEX IF NOT EXISTS idx_push_abo_person ON app.push_abo (person);

COMMENT ON TABLE app.push_abo IS
  'Web-Push-Abo je Gerät (ADR 0576, Spike V6): Endpunkt beim Push-Dienst des Herstellers und die Schlüssel des Geräts für die Ende-zu-Ende-Verschlüsselung.';

COMMIT;
