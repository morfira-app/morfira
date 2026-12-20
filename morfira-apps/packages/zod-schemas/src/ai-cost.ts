import { z } from 'zod';

/**
 * Cost of AI in an instance currency (ADR 0182).
 *
 * The operator maintains three things in the “KI-Verbrauch” (AI usage) tab: the **instance currency** (default EUR),
 * **exchange rates** per foreign currency (by hand — no lookup from the internet) and a
 * **price list** per connection and model for calls whose provider reports no costs.
 */

/** Where the cost of a usage row comes from (`ai_usage.cost_source`, mig. 155). */
export const AI_COST_SOURCES = [
  /** The provider reported it (OpenRouter `usage.cost`) — always wins. */
  'provider',
  /** From the price list times the tokens, at call time (or explicitly recomputed). */
  'price_list',
  /** Neither reported nor a price maintained. */
  'none',
] as const;
export type AiCostSource = (typeof AI_COST_SOURCES)[number];

/** Default of the instance currency as long as none is set. */
export const AI_COST_DEFAULT_CURRENCY = 'EUR'; // format-locale: ok (AI costs have their own currency setting, ADR 0182)

/** ISO 4217 code, three capital letters. */
export const currencyCodeSchema = z
  .string()
  .trim()
  .regex(/^[A-Z]{3}$/, 'currency must be a three-letter ISO code (e.g. EUR)');

/**
 * What a price applies to — as a model identifier, as the platform writes it everywhere:
 * `@openrouter/anthropic/claude-sonnet-5` (connection + model) or `@openrouter` alone (fallback
 * for any model of this connection). Without a connection a price would be ambiguous: the same model
 * costs something different via OpenRouter than directly at the manufacturer.
 */
export const aiPriceModelRefSchema = z
  .string()
  .trim()
  .max(300)
  .regex(
    /^@[a-z0-9][a-z0-9-]*(\/\S.*)?$/,
    'model must look like @<connection>/<model> or @<connection> (fallback for all its models)'
  );

/** Price per 1 million tokens — the unit in which providers publish their prices. */
const preisJeMillion = z.number().min(0).max(1_000_000);

export const aiPriceSchema = z.object({
  modelRef: aiPriceModelRefSchema,
  inputPerMillion: preisJeMillion,
  outputPerMillion: preisJeMillion,
  currency: currencyCodeSchema,
  note: z.string().trim().max(500).nullable().optional(),
});
export type AiPriceInput = z.infer<typeof aiPriceSchema>;

/** A rate: 1 unit of the foreign currency = `rate` units of the instance currency. */
export const aiExchangeRateSchema = z.object({
  rate: z.number().positive().max(1_000_000),
});
export type AiExchangeRateInput = z.infer<typeof aiExchangeRateSchema>;

/** The instance currency (`ai.cost.currency`). */
export const aiCostCurrencySchema = z.object({ currency: currencyCodeSchema });
export type AiCostCurrencyInput = z.infer<typeof aiCostCurrencySchema>;
