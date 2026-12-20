-- 269_bestandteil_abgleich.sql
-- The built-in parts come with the version (ADR 0451).
--
-- Until here the Core administration and Knowledge got into the system by hand (`seed-core-console.sh`,
-- `seed-wissen.sh` with admin token), and an upgrade did not lift them: a production instance ran on
-- 2026-11-14 on `ecbf3be4`, its Console on the bundle of 2026-10-11 (spike V3). Now the
-- backend reconciles at startup (`services/werk-abgleich.ts`): if a built-in part is missing, it creates it; if
-- the last applied checksum differs from the bundle in the image, it lifts it.
--
-- **The state belongs in the database, not in the process** — one row per built-in part:
--   * `pruefsumme`, `angewandt_am`, `fassung`, `software`: what was last **applied** (sha256 over
--     the canonical JSON after rewriting the Core host), when, as which version of the app
--     (`application_version.version`, origin “werk”) and with which software (`SUITE_VERSION`).
--     “Equal” means: this checksum — then the reconciliation does nothing.
--   * `letzter_fehler`, `geprueft_am`: startup never fails on the reconciliation; every error is here
--     with its reason, and the operations check reports it.
--   * `geheimnisse`: what was missing when writing the app's own Core keys (no key in the
--     environment, no `SECRETS_KEY`) — NULL means: set.
-- Simultaneous runs are excluded by an advisory lock, not by this table.
--
-- Without a foreign key to `application`: the row describes the built-in part, not an app — it
-- exists also if creating failed. The reconciliation finds the app via `system_key`.
-- Reader role: nothing secret (the error text never names keys, only their names); the table inherits
-- the default privileges of the schema.

BEGIN;

CREATE TABLE IF NOT EXISTS app.bestandteil_abgleich (
  system_key      text PRIMARY KEY,
  pruefsumme      text,
  angewandt_am    timestamptz,
  fassung         integer,
  software        text,
  letzter_fehler  text,
  geheimnisse     text,
  geprueft_am     timestamptz NOT NULL DEFAULT now()
);

COMMENT ON TABLE app.bestandteil_abgleich IS
  'Abgleich der Bestandteile von Morfira mit dem Bündel der laufenden Version (ADR 0451) — eine Zeile je system_key.';
COMMENT ON COLUMN app.bestandteil_abgleich.pruefsumme IS
  'sha256 des zuletzt ANGEWANDTEN Bündels (kanonisches JSON nach dem Core-Host-Rewrite, vor dem Schema-Parse).';
COMMENT ON COLUMN app.bestandteil_abgleich.letzter_fehler IS
  'Grund, wenn der letzte Lauf scheiterte — NULL, wenn er gelang. Der Start scheitert nie daran.';
COMMENT ON COLUMN app.bestandteil_abgleich.geheimnisse IS
  'Was beim Schreiben der App-eigenen Core-Schlüssel fehlte (Namen, nie Werte) — NULL = gesetzt.';

COMMIT;
