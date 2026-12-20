-- 210_resource_pruefsumme.sql
-- Every stored file gets its SHA-256 checksum (ADR 0319).
--
-- An incoming e-invoice is an original: it must be kept unchanged, and whoever reads it
-- later should be able to see that it is still the same. `application_resource` so far knew
-- only name, type and size. The checksum is computed on storing (upload, inbox,
-- `save_resource`); older files keep NULL — computing it for them afterward would prove nothing about
-- their state when stored.

BEGIN;

ALTER TABLE app.application_resource
  ADD COLUMN IF NOT EXISTS sha256 text
    CONSTRAINT application_resource_sha256_hex CHECK (sha256 IS NULL OR sha256 ~ '^[0-9a-f]{64}$');

COMMENT ON COLUMN app.application_resource.sha256 IS
  'SHA-256 der Bytes beim Ablegen (hex). NULL bei Dateien von vor Migration 210.';

COMMIT;
