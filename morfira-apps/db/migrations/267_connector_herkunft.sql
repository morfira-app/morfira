-- 267_connector_herkunft.sql
-- Origin of an HTTP connector that was created from a template (ADR 0449).
--
-- A skill can supply connector templates via the seam `http-connector`. A connector created from one
-- belongs to the operator: no update of the skill touches it, and removing the skill leaves
-- it standing. So that one can still see on the connector what it arose from — and that the skill is missing or
-- has a newer version —, this column records the origin **compactly**:
--   { "art": "werk" | "datei" | "skill", "vorlage": <identifier>, "titel": …, "stand": "YYYY-MM-DD",
--     "skill": { "key": …, "name": …, "version": … } }   -- `skill` only when art = skill
-- Set only on creating from a template (`connectorAusVorlage`); connectors created by hand, imported
-- and older ones carry NULL. The column travels in no bundle and no export (both name
-- their columns explicitly) — it describes this instance.
--
-- Reader role: the column carries nothing secret (identifiers, titles, versions). `app_reader` reads
-- `application_http_connector` anyway (the configuration carries only references to secrets); a new
-- column inherits the table permission — deliberately nothing to withdraw here.

BEGIN;

ALTER TABLE app.application_http_connector ADD COLUMN IF NOT EXISTS herkunft jsonb;

COMMENT ON COLUMN app.application_http_connector.herkunft IS
  'Woraus der Connector angelegt wurde (ADR 0449): art werk|datei|skill, vorlage, titel, stand, skill{key,name,version}. NULL: von Hand, importiert oder älter.';

COMMIT;
