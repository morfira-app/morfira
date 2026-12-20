-- 257_bauen_von_aussen.sql
-- Building from outside (ADR 0427).
--
-- 1. `mcp_client.bauen_bis`: the **build approval** of a personal account. Only an instance admin
--    sets it, and only for themselves — established in their session, because without a session the
--    admin level is unknown with OIDC and LDAP (P5). It expires at most 7 days after creation: the
--    short deadline limits how long a revoked admin group has an after-effect (E30).
-- 2. `mcp_bau_sitzung`: the **bracket** around a build from outside (E32). A foreign agent builds via many
--    stateless MCP calls; per account and app there is at most one open session with run
--    (`ai_run`) and checkpoint (`application_version`). `build_finish` or 30 minutes of inactivity close it.

BEGIN;

ALTER TABLE app.mcp_client ADD COLUMN IF NOT EXISTS bauen_bis timestamptz;

DO $$
BEGIN
  IF NOT EXISTS (SELECT 1 FROM pg_constraint WHERE conname = 'mcp_client_bauen_persoenlich') THEN
    ALTER TABLE app.mcp_client ADD CONSTRAINT mcp_client_bauen_persoenlich
      CHECK (
        bauen_bis IS NULL
        OR (besitzer IS NOT NULL AND bauen_bis <= created_at + interval '7 days')
      );
  END IF;
END $$;

COMMENT ON COLUMN app.mcp_client.bauen_bis IS
  'Bau-Freigabe eines persönlichen Zugangs (ADR 0427): bis wann sein Agent Struktur bauen darf. Nur aus einer Admin-Sitzung, höchstens 7 Tage.';

CREATE TABLE IF NOT EXISTS app.mcp_bau_sitzung (
  id             serial PRIMARY KEY,
  zugang_id      integer NOT NULL REFERENCES app.mcp_client (id) ON DELETE CASCADE,
  app_id         integer REFERENCES app.application (id) ON DELETE SET NULL,
  run_id         integer REFERENCES app.ai_run (id) ON DELETE SET NULL,
  checkpoint_id  integer REFERENCES app.application_version (id) ON DELETE SET NULL,
  aufrufe        jsonb NOT NULL DEFAULT '[]'::jsonb,
  begonnen       timestamptz NOT NULL DEFAULT now(),
  zuletzt        timestamptz NOT NULL DEFAULT now(),
  geschlossen    timestamptz,
  schluss        text CHECK (schluss IN ('fertig', 'ruhe', 'entzogen'))
);

-- At most one open session per account and app — two simultaneous first calls open one.
CREATE UNIQUE INDEX IF NOT EXISTS mcp_bau_sitzung_offen_idx
  ON app.mcp_bau_sitzung (zugang_id, app_id) WHERE geschlossen IS NULL;

COMMENT ON TABLE app.mcp_bau_sitzung IS
  'Klammer eines Baus von außen (ADR 0427): Lauf und Checkpoint über viele MCP-Aufrufe eines Zugangs in einer App.';

COMMIT;
