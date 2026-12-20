-- 296_betreuer_wartung.sql
-- ADR 0518 (remote care): maintenance window and second factor.
--
-- A caretaker with `wartung:act` intervenes only in a window that the customer opens; every action
-- additionally needs a TOTP code (secret in the secret store, not here). `totp_letzter_schritt`
-- holds the last used time step — every code is valid once. Every action, including a rejected one,
-- is in `betreuer_handlung`; the customer sees the log.

ALTER TABLE app.betreuer
  ADD COLUMN IF NOT EXISTS totp_eingerichtet_am TIMESTAMPTZ,
  ADD COLUMN IF NOT EXISTS totp_letzter_schritt BIGINT;

CREATE TABLE IF NOT EXISTS app.betreuer_fenster (
  id              SERIAL PRIMARY KEY,
  betreuer_id     INTEGER NOT NULL REFERENCES app.betreuer(id) ON DELETE CASCADE,
  zweck           TEXT NOT NULL,
  handlungen      JSONB NOT NULL,
  geoeffnet_von   TEXT NOT NULL,
  geoeffnet_am    TIMESTAMPTZ NOT NULL DEFAULT now(),
  endet_am        TIMESTAMPTZ NOT NULL,
  geschlossen_am  TIMESTAMPTZ,
  geschlossen_von TEXT
);
CREATE INDEX IF NOT EXISTS betreuer_fenster_betreuer_idx ON app.betreuer_fenster (betreuer_id, endet_am);

CREATE TABLE IF NOT EXISTS app.betreuer_handlung (
  id          SERIAL PRIMARY KEY,
  betreuer_id INTEGER NOT NULL REFERENCES app.betreuer(id) ON DELETE CASCADE,
  fenster_id  INTEGER REFERENCES app.betreuer_fenster(id) ON DELETE SET NULL,
  handlung    TEXT NOT NULL,
  am          TIMESTAMPTZ NOT NULL DEFAULT now(),
  ok          BOOLEAN NOT NULL,
  grund       TEXT
);
CREATE INDEX IF NOT EXISTS betreuer_handlung_betreuer_idx ON app.betreuer_handlung (betreuer_id, am DESC);
