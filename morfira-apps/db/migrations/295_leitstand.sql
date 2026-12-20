-- 295_leitstand.sql
-- ADR 0517 (remote care): the control center — the instances that report to this
-- Morfira (push from ADR 0516). Flat root like `betreuer`: an entry belongs to no app.
--
-- One token per entry (only as hash) for the inbound address and a secret for verifying the signature
-- (in the secret store, not here). `instanz_kennung` is fixed with the first valid report;
-- after that the entry accepts only reports from exactly this instance — a passed-on token does not make
-- a second instance invisible. `zuletzt_gesendet_am` holds the send time of the last report:
-- an older or equally old one is rejected (replay).

CREATE TABLE IF NOT EXISTS app.leitstand_instanz (
  id                   SERIAL PRIMARY KEY,
  name                 TEXT NOT NULL,
  kontakt              TEXT,
  token_hash           TEXT NOT NULL UNIQUE,
  angelegt_von         TEXT NOT NULL,
  created_at           TIMESTAMPTZ NOT NULL DEFAULT now(),
  revoked_at           TIMESTAMPTZ,
  instanz_kennung      UUID,
  zuletzt_am           TIMESTAMPTZ,
  zuletzt_gesendet_am  TIMESTAMPTZ,
  meldungen            BIGINT NOT NULL DEFAULT 0,
  status               TEXT,
  status_code          INTEGER,
  bericht              JSONB,
  bericht_am           TIMESTAMPTZ,
  alarme               JSONB NOT NULL DEFAULT '[]'::jsonb,
  abgelehnt_am         TIMESTAMPTZ,
  abgelehnt_grund      TEXT
);

CREATE INDEX IF NOT EXISTS leitstand_instanz_aktiv_idx
  ON app.leitstand_instanz (name) WHERE revoked_at IS NULL;
