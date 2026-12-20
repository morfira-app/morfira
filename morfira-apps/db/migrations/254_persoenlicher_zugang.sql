-- 254_persoenlicher_zugang.sql
-- The agent of a person (ADR 0423).
--
-- Until here an MCP account belonged to a project: its permissions were on the account (scopes, apps,
-- optionally a role), the responsible person was only a name in the evidence. A **personal**
-- account belongs to a person (`besitzer`, owner) and has **no permissions of its own**: on every call what
-- this person may do today applies — their pages, their level, never that of an admin. The person creates it
-- themselves if the operator allows it (instance setting `mcp.persoenliche_zugaenge`).
--
-- The condition records what a personal account is, even against a write path that does not know
-- the rules of the service:
--   - it stands behind itself (`verantwortlich = besitzer`, E7 had foreseen the case),
--   - it is tied to no role (its boundary is the person),
--   - it expires, at the latest 90 days after creation (E18) — with OIDC and LDAP the deadline is the
--     only boundary that reliably reaches a departure.

BEGIN;

ALTER TABLE app.mcp_client ADD COLUMN IF NOT EXISTS besitzer text;

DO $$
BEGIN
  IF NOT EXISTS (
    SELECT 1 FROM pg_constraint WHERE conname = 'mcp_client_persoenlich'
  ) THEN
    ALTER TABLE app.mcp_client ADD CONSTRAINT mcp_client_persoenlich
      CHECK (
        besitzer IS NULL
        OR (
          verantwortlich = besitzer
          AND fachrolle IS NULL
          AND expires_at IS NOT NULL
          AND expires_at <= created_at + interval '90 days'
        )
      );
  END IF;
END $$;

CREATE INDEX IF NOT EXISTS mcp_client_besitzer_idx
  ON app.mcp_client (besitzer) WHERE besitzer IS NOT NULL;

COMMENT ON COLUMN app.mcp_client.besitzer IS
  'Persönlicher Zugang: die Person, deren Rechte er je Aufruf trägt (ADR 0423). NULL = Zugang eines Projekts.';

COMMIT;
