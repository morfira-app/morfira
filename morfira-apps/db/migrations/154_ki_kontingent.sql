-- 154_ki_kontingent.sql
-- Rules for the AI quota (ADR 0181).
--
-- Since ADR 0180 `llm-client.ts` counts every model call in `ai_usage`. There was no limit:
-- a user, a script with a user token or a workflow in a loop drove up the bill at the
-- provider without a cap. Now the same facade checks **before** every call the rules of this table
-- against the daily usage from `ai_usage` — no counter table (spike V2: the sums over the
-- timestamp index cost ~2 ms).
--
-- A rule applies to a **scope**: the whole instance, an app (`scope_ref` = app identifier),
-- a cost bearer (`user`, `scope_ref` = login or system bearer name as in `ai_usage.bearer`)
-- or a function (`function`, `scope_ref` = kind as in `ai_usage.kind`, e.g. `builder`). If
-- several apply, the strictest decides (decision E2).
--
-- The limit is stated in **tokens per day** (mandatory, E1: every provider reports them). Costs are
-- optional and apply only against rows of the same currency — today they are reported only by
-- OpenRouter (USD); a conversion is a phase of its own. The “day” is the calendar day in
-- `ai.usage.timezone` (default Europe/Berlin), not the UTC day of the database.
--
-- `enforce = false` only warns (ops alarm, hint in the AI element), `enforce = true` blocks at 100 %
-- with 429. `last_alert_state`/`last_alert_day` debounce the alarm: per rule and day once
-- “warning”, once “exhausted” — like Core ADR-013.

BEGIN;

CREATE TABLE IF NOT EXISTS app.ai_budget (
  id               SERIAL PRIMARY KEY,
  scope            TEXT NOT NULL CHECK (scope IN ('instance', 'app', 'user', 'function')),
  -- NULL exactly for `instance`; otherwise app identifier, cost bearer or kind (as text).
  scope_ref        TEXT,
  limit_tokens     BIGINT NOT NULL CHECK (limit_tokens > 0),
  limit_cost       NUMERIC(18, 6) CHECK (limit_cost IS NULL OR limit_cost > 0),
  currency         TEXT CHECK (currency IS NULL OR currency ~ '^[A-Z]{3}$'),
  warn_percent     INTEGER NOT NULL DEFAULT 80 CHECK (warn_percent BETWEEN 1 AND 100),
  enforce          BOOLEAN NOT NULL DEFAULT false,
  active           BOOLEAN NOT NULL DEFAULT true,
  note             TEXT,
  -- Debouncing of the alarm: the last reported state and the day (instance time zone) on which.
  last_alert_state TEXT CHECK (last_alert_state IN ('warning', 'exhausted')),
  last_alert_day   DATE,
  created_at       TIMESTAMPTZ NOT NULL DEFAULT now(),
  created_by       TEXT,
  updated_at       TIMESTAMPTZ NOT NULL DEFAULT now(),
  updated_by       TEXT,
  CONSTRAINT ai_budget_scope_ref CHECK ((scope = 'instance') = (scope_ref IS NULL)),
  -- An amount without a currency would be incomparable — dollars and euros are never added.
  CONSTRAINT ai_budget_cost_currency CHECK ((limit_cost IS NULL) = (currency IS NULL))
);

-- One rule per scope: two instance rules would have been allowed (the strictest wins anyway),
-- but which of them the operator is currently editing would no longer be possible to say.
CREATE UNIQUE INDEX IF NOT EXISTS uq_ai_budget_scope
  ON app.ai_budget (scope, COALESCE(scope_ref, ''));

COMMENT ON TABLE app.ai_budget IS
  'KI-Kontingent: Tagesgrenzen je Instanz/App/Kostenträger/Funktion, geprüft in llm-client.ts '
  'gegen ai_usage vor jedem Modellaufruf (ADR 0181).';

-- Decision E5: measure from day 1, enforcement off. Exactly one instance rule that **never blocks**
-- (`enforce = false`) and is so generous that nobody reaches it today — the highest day of a
-- production instance was 3.6 million tokens (2026-09-01, build agent). Existing installations behave
-- unchanged as a result; the operator first sees the real usage and then sets limits.
INSERT INTO app.ai_budget (scope, scope_ref, limit_tokens, warn_percent, enforce, active, note,
                           created_by, updated_by)
SELECT 'instance', NULL, 10000000, 80, false, true,
       'Vorgabe bei Einführung: misst und warnt, sperrt nicht (ADR 0181, E5).', 'system', 'system'
 WHERE NOT EXISTS (SELECT 1 FROM app.ai_budget WHERE scope = 'instance');

COMMIT;
