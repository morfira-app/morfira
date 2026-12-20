-- 157_pii_messmodus.sql
-- Measurement mode of PII protection in the AI path (ADR 0186).
--
-- Every model call has written a row to `ai_usage` since ADR 0180. Now it additionally records
-- whether the connection leaves the house, and — only then — how many personal-data patterns the
-- outgoing content carried. Nothing is changed, only counted: after the measurement week it is decided
-- from these figures whether pseudonymization can be switched on without false alarms.
--
-- `data_location`: `local` | `external` at call time (set on the connection, otherwise
--   default from its address). NULL for rows before this migration — they were not classified.
-- `pii_mode`: what happened to the content. Phase 1 only knows `measure` (detected and counted, nothing
--   changed); NULL = not examined (local connection, existing data). Later phases extend the
--   list with their own migration.
-- `pii_counts`: hits per type (`{"email": 2, "iban": 1}`), `{}` = examined, nothing found,
--   NULL = not examined or the detection failed. **Never values.**
-- `pii_files`: image and PDF blocks to an external connection — a text filter cannot
--   read them (phase 3 blocks them, E3).
-- `pii_incomplete`: the detection failed or hit its upper limit; the figures are
--   then a lower bound. An error never tips over the call, but is counted visibly this way (like S-14).
--
-- No index: the evaluation reads, like the rest of the view, via `idx_ai_usage_created` (mig. 153).

BEGIN;

ALTER TABLE app.ai_usage ADD COLUMN IF NOT EXISTS data_location TEXT;
ALTER TABLE app.ai_usage ADD COLUMN IF NOT EXISTS pii_mode TEXT;
ALTER TABLE app.ai_usage ADD COLUMN IF NOT EXISTS pii_counts JSONB;
ALTER TABLE app.ai_usage ADD COLUMN IF NOT EXISTS pii_files INTEGER;
ALTER TABLE app.ai_usage ADD COLUMN IF NOT EXISTS pii_incomplete BOOLEAN NOT NULL DEFAULT false;

ALTER TABLE app.ai_usage DROP CONSTRAINT IF EXISTS ai_usage_data_location;
ALTER TABLE app.ai_usage ADD CONSTRAINT ai_usage_data_location
  CHECK (data_location IS NULL OR data_location IN ('local', 'external'));

-- Only what leaves the house is examined; the counting belongs to the examination.
ALTER TABLE app.ai_usage DROP CONSTRAINT IF EXISTS ai_usage_pii_mode;
ALTER TABLE app.ai_usage ADD CONSTRAINT ai_usage_pii_mode
  CHECK ((pii_mode IS NULL OR (pii_mode = 'measure' AND data_location = 'external'))
         AND (pii_counts IS NULL OR (pii_mode IS NOT NULL AND jsonb_typeof(pii_counts) = 'object'))
         AND (pii_files IS NULL OR (pii_mode IS NOT NULL AND pii_files >= 0)));

COMMENT ON COLUMN app.ai_usage.pii_counts IS
  'Messmodus PII-Schutz (ADR 0186): Anzahl personenbezogener Muster je Typ im ausgehenden Inhalt '
  'eines Aufrufs an eine externe Verbindung — nie Werte.';

COMMIT;
