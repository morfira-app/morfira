-- 302_assistent.sql
-- The personal assistant (ADR 0546; Core ADR-094).
--
-- Two things:
--
-- 1. **An access “im Auftrag” (on behalf of)** (`mcp_client.im_auftrag`). It belongs to the Core, not to a person, and
--    may itself do **nothing**: on every call the Core names the person for whom its run is running, and
--    Morfira computes that person's permissions — like the personal access (ADR 0423), only without a token per person.
--    The condition ensures that it neither belongs to a person nor hangs on a role: its
--    boundary comes per call, not from the row.
--
-- 2. **Who has an assistant** (`assistent`). One row per person — the anchor for everything that with the
--    personal access hung on the token: set up since when (“end sessions” afterwards takes it
--    away), paused, last seen (without a heartbeat it rests, decision E8 instead of the 90 days).
--    `verlaengert_am` records when Morfira last renewed the agent's term in the Core: the Core
--    lets every personal agent expire after 90 days; as long as the person lives, Morfira
--    extends it by itself.

BEGIN;

ALTER TABLE app.mcp_client ADD COLUMN IF NOT EXISTS im_auftrag boolean NOT NULL DEFAULT false;

DO $$
BEGIN
  IF NOT EXISTS (SELECT 1 FROM pg_constraint WHERE conname = 'mcp_client_im_auftrag') THEN
    ALTER TABLE app.mcp_client ADD CONSTRAINT mcp_client_im_auftrag
      CHECK (NOT im_auftrag OR (besitzer IS NULL AND fachrolle IS NULL));
  END IF;
END $$;

COMMENT ON COLUMN app.mcp_client.im_auftrag IS
  'Zugang im Auftrag (ADR 0546): ohne eigene Rechte; die Person nennt der Core je Aufruf (X-End-User).';

CREATE TABLE IF NOT EXISTS app.assistent (
  person          text PRIMARY KEY,
  agent           text NOT NULL,
  eingerichtet_am timestamptz NOT NULL DEFAULT now(),
  pausiert        boolean NOT NULL DEFAULT false,
  zuletzt_gesehen timestamptz NOT NULL DEFAULT now(),
  verlaengert_am  timestamptz NOT NULL DEFAULT now()
);

COMMENT ON TABLE app.assistent IS
  'Persönlicher Assistent je Person (ADR 0546): der Agent im Core und sein Lebenszyklus in Morfira.';

COMMIT;
