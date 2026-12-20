-- 190_pii_schutz_aktionen.sql
-- PII protection in the AI path, phase 2 (ADR 0255).
--
-- Until here `ai_usage.pii_mode` knew only `measure` (mig. 157): detected and counted, nothing
-- changed. Since ADR 0255 the column holds the **applied action** of the connection:
--   `pseudonymize` — values replaced by placeholders, answer translated back (default for external),
--   `redact`       — blacked out, without translating back,
--   `block`        — call with a hit did not go out (`ok = false`, `AI_PII_BLOCKED`),
--   `measure`      — only counted (as before).
-- `pii_counts` counts the same in every action: the hits in the outgoing content — when
-- pseudonymizing, that is, how many values were replaced. Never values.
--
-- Still only what leaves the house is examined: a local connection never has an action.

BEGIN;

ALTER TABLE app.ai_usage DROP CONSTRAINT IF EXISTS ai_usage_pii_mode;
ALTER TABLE app.ai_usage ADD CONSTRAINT ai_usage_pii_mode
  CHECK ((pii_mode IS NULL
          OR (pii_mode IN ('measure', 'pseudonymize', 'redact', 'block')
              AND data_location = 'external'))
         AND (pii_counts IS NULL OR (pii_mode IS NOT NULL AND jsonb_typeof(pii_counts) = 'object'))
         AND (pii_files IS NULL OR (pii_mode IS NOT NULL AND pii_files >= 0)));

COMMENT ON COLUMN app.ai_usage.pii_mode IS
  'PII-Schutz (ADR 0186/0255): angewandte Aktion an einer externen Verbindung — measure, '
  'pseudonymize, redact oder block; NULL = nicht untersucht.';

COMMIT;
