-- 156_assistent_budget_ueberfuehren.sql
-- The daily budget of the user assistant becomes a rule of the AI quota (ADR 0183).
--
-- Until now the assistant kept its own counter (ADR 0102): `assistant.daily_turns` model
-- turns per user and day (default 200, `0` = off), summed from the audit log and checked once before
-- every request. Alongside, since ADR 0181 the shared checkpoint checks before every model call the
-- rules from `ai_budget` — two limits, two counters, two messages for the same work.
--
-- 1. **Function rule “per cost bearer”** (`per_bearer`). The old budget applied per user, but only
--    for the function `assistant`. In the rule set that could not be expressed: `user` means **one**
--    specific cost bearer, `function` **all together**. A function rule with `per_bearer = true`
--    counts per cost bearer separately — each has their own limit, the usage of one does not
--    block the other. Only for `function` (check below); instance and app per cost bearer would be
--    the same column, but have not been ordered.
--
-- 2. **The old setting is rewritten** — into an enforcing rule, because the old budget
--    enforced. Unit tokens instead of turns (E1/E7): 5,000 tokens per turn. Measured on a
--    production instance (2026-09-25): two requests, six turns, 18,436 tokens — on average 3,073 per turn,
--    in the more expensive request 3,365. A turn gets more expensive with the conversation and with the rows read;
--    5,000 lies clearly above that, so that nobody is blocked earlier than before. The default
--    200 turns thus becomes 1,000,000 tokens per user and day.
--      - set ⇒ rule with the converted value;
--      - not set or unreadable ⇒ rule from the default 200 (the old code read it the same way);
--      - `0` (off) ⇒ the rule is created **inactive and non-enforcing**: no limit as before, but
--        the operator sees where they would switch it on.
--    After that the setting is **deleted** — it is no longer read (ADR 0183: one source).
--    The old value is in the note of the rule. If the setting reappears later, the
--    tab “KI-Verbrauch” (AI usage) reports it instead of silently ignoring it.
--
-- Repeatable: if the rule already exists, a second run creates no duplicate.

BEGIN;

ALTER TABLE app.ai_budget ADD COLUMN IF NOT EXISTS per_bearer BOOLEAN NOT NULL DEFAULT false;

ALTER TABLE app.ai_budget DROP CONSTRAINT IF EXISTS ai_budget_per_bearer_scope;
ALTER TABLE app.ai_budget ADD CONSTRAINT ai_budget_per_bearer_scope
  CHECK (NOT per_bearer OR scope = 'function');

-- One rule per scope — and “per cost bearer” is a scope of its own: a function rule for all
-- together (e.g. 5 million for the assistant in total) and one per cost bearer do not
-- exclude each other.
DROP INDEX IF EXISTS app.uq_ai_budget_scope;
CREATE UNIQUE INDEX IF NOT EXISTS uq_ai_budget_scope
  ON app.ai_budget (scope, COALESCE(scope_ref, ''), per_bearer);

COMMENT ON COLUMN app.ai_budget.per_bearer IS
  'Nur bei scope = function: die Grenze gilt je Kostenträger getrennt statt für alle zusammen (ADR 0183).';

-- Read the old setting like the old code (`Number(raw)`, finite and >= 0, otherwise default 200).
-- An empty string was `0` there, that is, off.
WITH alt AS (
  SELECT (SELECT value FROM app.instance_setting WHERE key = 'assistant.daily_turns') AS roh
), turns AS (
  SELECT roh,
         roh IS NULL OR btrim(roh) = '' OR btrim(roh) ~ '^[0-9]+(\.[0-9]+)?$' AS lesbar,
         CASE
           WHEN roh IS NULL THEN 200::numeric
           WHEN btrim(roh) = '' THEN 0::numeric
           WHEN btrim(roh) ~ '^[0-9]+(\.[0-9]+)?$' THEN btrim(roh)::numeric
           ELSE 200::numeric
         END AS n
    FROM alt
)
INSERT INTO app.ai_budget (scope, scope_ref, per_bearer, limit_tokens, warn_percent, enforce, active,
                           note, created_by, updated_by)
SELECT 'function', 'assistant', true,
       -- Off: the value of the default, so that switching it on has a sensible limit.
       CASE WHEN n = 0 THEN 1000000
            ELSE LEAST(GREATEST(ceil(n * 5000), 1), 1000000000000)::bigint END,
       80,
       n > 0,
       n > 0,
       CASE
         WHEN roh IS NULL THEN
           'Übernommen aus dem Assistent-Tagesbudget (Vorgabe 200 Turns × 5 000 Tokens, ADR 0183).'
         WHEN n = 0 THEN
           'assistant.daily_turns war 0 (aus) — Regel angelegt, aber nicht aktiv (ADR 0183).'
         WHEN NOT lesbar THEN
           'assistant.daily_turns = „' || left(btrim(roh), 40) || '“ war nicht lesbar — wie bisher '
           || 'die Vorgabe 200 Turns × 5 000 Tokens (ADR 0183).'
         ELSE
           'Übernommen aus assistant.daily_turns = ' || left(btrim(roh), 40)
           || ' Turns × 5 000 Tokens (ADR 0183).'
       END,
       'system', 'system'
  FROM turns
 WHERE NOT EXISTS (
   SELECT 1 FROM app.ai_budget
    WHERE scope = 'function' AND scope_ref = 'assistant' AND per_bearer
 );

DELETE FROM app.instance_setting WHERE key = 'assistant.daily_turns';

COMMIT;
