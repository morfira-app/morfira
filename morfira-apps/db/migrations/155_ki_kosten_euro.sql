-- 155_ki_kosten_euro.sql
-- Cost of the AI in an instance currency (ADR 0182).
--
-- Until now Apps only knew what the provider itself reports (OpenRouter: `usage.cost` in US dollars,
-- ADR 0180). Calls through Core (`@env/…`), Anthropic directly or a local model had tokens
-- but no cost — and a cost limit applied only against rows of the same currency (ADR 0181).
--
-- Three building blocks:
--
-- 1. **Origin of the cost per row** (`ai_usage.cost_source`): `provider` (the provider
--    reported it), `price_list` (from the price list below times the tokens) or `none` (no price).
--    The cost is stored **at call time** — a price snapshot: whoever later changes a
--    price does not rewrite yesterday's bill. Existing rows with cost all come
--    from the provider; the rest stay `none`. A recalculation without cost exists only as an
--    explicitly triggered admin action with preview — **not here**: a migration does not yet know
--    a price, and if it computed with one, nobody would know that it had happened.
--
-- 2. **Price list** (`ai_price`): price per 1 million input and output tokens (this is how
--    OpenRouter, Anthropic and OpenAI publish their prices — copy instead of converting), with currency, bound
--    to connection (slug) and model. `model IS NULL` is the fallback for all models of the
--    connection. A price of 0 is allowed and something different from “no price”: a local model
--    costs nothing, and that should be stated as such. The slug instead of a foreign key, because the
--    env connection (`@env/…`) has no row in `llm_connection` and a price describes the call,
--    it does not manage the connection.
--
-- 3. **Exchange rates** (`ai_exchange_rate`): 1 `from_currency` = `rate` `to_currency`, maintained by
--    hand, with date and name of the last maintenance. No automatic rate lookup: the instance
--    runs on-prem and does not ask anyone on the internet on its own (ADR 0182). Conversion happens at
--    evaluation into the instance currency (`ai.cost.currency`, default EUR); a rate with a different
--    target currency stays in place but does not apply.

BEGIN;

ALTER TABLE app.ai_usage ADD COLUMN IF NOT EXISTS cost_source TEXT NOT NULL DEFAULT 'none';

-- Existing data: cost so far existed only if the provider reported it.
UPDATE app.ai_usage SET cost_source = 'provider' WHERE cost IS NOT NULL AND cost_source = 'none';

ALTER TABLE app.ai_usage DROP CONSTRAINT IF EXISTS ai_usage_cost_source;
-- Origin and amount belong together: `none` exactly when there is no amount. This way the
-- evaluation can count “without price” without having to guess, and the recalculation finds its rows.
ALTER TABLE app.ai_usage ADD CONSTRAINT ai_usage_cost_source
  CHECK (cost_source IN ('provider', 'price_list', 'none')
         AND (cost_source = 'none') = (cost IS NULL));

CREATE TABLE IF NOT EXISTS app.ai_price (
  id                SERIAL PRIMARY KEY,
  -- Slug of the connection as in `ai_usage.connection_slug` (also `env`).
  connection_slug   TEXT NOT NULL CHECK (connection_slug ~ '^[a-z0-9][a-z0-9-]*$'),
  -- Model without connection prefix as in `ai_usage.model`; NULL = fallback of the connection.
  model             TEXT CHECK (model IS NULL OR model <> ''),
  input_per_million  NUMERIC(18, 6) NOT NULL CHECK (input_per_million >= 0),
  output_per_million NUMERIC(18, 6) NOT NULL CHECK (output_per_million >= 0),
  currency          TEXT NOT NULL CHECK (currency ~ '^[A-Z]{3}$'),
  note              TEXT,
  created_at        TIMESTAMPTZ NOT NULL DEFAULT now(),
  created_by        TEXT,
  updated_at        TIMESTAMPTZ NOT NULL DEFAULT now(),
  updated_by        TEXT
);

-- One price per connection and model (and one fallback per connection): two prices for the same
-- model would leave open which one applies.
CREATE UNIQUE INDEX IF NOT EXISTS uq_ai_price_model
  ON app.ai_price (connection_slug, COALESCE(model, ''));

COMMENT ON TABLE app.ai_price IS
  'Preisliste der KI je Verbindung + Modell (je 1 Mio. Tokens), für Aufrufe, deren Anbieter keine '
  'Kosten meldet; gelesen von llm-client.ts zum Aufrufzeitpunkt (ADR 0182).';

CREATE TABLE IF NOT EXISTS app.ai_exchange_rate (
  from_currency TEXT NOT NULL CHECK (from_currency ~ '^[A-Z]{3}$'),
  to_currency   TEXT NOT NULL CHECK (to_currency ~ '^[A-Z]{3}$'),
  -- 1 from_currency = rate to_currency.
  rate          NUMERIC(18, 8) NOT NULL CHECK (rate > 0),
  updated_at    TIMESTAMPTZ NOT NULL DEFAULT now(),
  updated_by    TEXT,
  PRIMARY KEY (from_currency, to_currency),
  CHECK (from_currency <> to_currency)
);

COMMENT ON TABLE app.ai_exchange_rate IS
  'Von Hand gepflegte Umrechnungskurse für die KI-Kosten in die Instanz-Währung '
  '(ai.cost.currency); keine automatische Abfrage (ADR 0182).';

COMMIT;
