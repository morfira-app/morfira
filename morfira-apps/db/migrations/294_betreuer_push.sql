-- 294_betreuer_push.sql
-- ADR 0516 (remote care): push to a caretaker — the instance sends its
-- status report (ADR 0513) every 15 minutes and alarms immediately to an address of the caretaker, signed
-- with a secret per caretaker (in the secret store, not here).
--
-- `push_privat`: the address is in the own network (VPN to the IT service provider) — the SSRF protection then allows
-- exactly this host, no other. The last outcome is kept here so the customer sees whether the
-- report arrives; as a key (`http_503`, `nicht_erreichbar`, `zertifikat`), never as foreign text.

ALTER TABLE app.betreuer
  ADD COLUMN IF NOT EXISTS push_url             TEXT,
  ADD COLUMN IF NOT EXISTS push_privat          BOOLEAN NOT NULL DEFAULT false,
  ADD COLUMN IF NOT EXISTS push_zuletzt_am      TIMESTAMPTZ,
  ADD COLUMN IF NOT EXISTS push_zuletzt_ok      BOOLEAN,
  ADD COLUMN IF NOT EXISTS push_zuletzt_grund   TEXT,
  ADD COLUMN IF NOT EXISTS push_fehler_in_folge INTEGER NOT NULL DEFAULT 0;
