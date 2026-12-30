import {
  AI_COST_DEFAULT_CURRENCY,
  type AiCostSource,
  type AiPriceInput,
} from '@morfira/zod-schemas';
import { pool } from '../../db/pool.js';
import { logger } from '../../logger.js';
import { AppError } from '../../middleware/error-handler.js';
import { getInstanceSetting } from '../instance-settings.js';
import { AI_DEFAULT_CONNECTION_KEY, formatModelRef, parseModelRef } from './llm-connections.js';
import type { LlmListPrice, LlmUsage } from './providers/types.js';
import { getLlmProviderMeta } from './providers/registry.js';

/**
 * **Cost of AI in an instance currency** (ADR 0182).
 *
 * Until ADR 0181, apps only knew the cost a provider reports itself (OpenRouter, in US dollars);
 * calls through Core, Anthropic directly, or a local model had tokens but no price. This file holds
 * the three building blocks that change that:
 *
 *  - **Cost determination per call** (`kostenErmitteln`, called by the counting point in
 *    `llm-client.ts`): reported provider cost takes precedence, otherwise price list × tokens,
 *    otherwise none. The amount is stored **at call time** together with its origin — a price
 *    snapshot: a later price change does not rewrite yesterday's bill.
 *  - **Conversion** (`umrechnen`) into the instance currency with a rate maintained by hand. If a
 *    rate is missing, the amount stays visible in its own currency and is **never** counted as 0.
 *  - **Recalculation** (`previewCostBackfill`/`runCostBackfill`): triggered once and explicitly,
 *    only for rows without cost — never automatically.
 *
 * No automatic exchange-rate lookup: the instance runs on-prem and does not talk to any service on
 * the internet on its own; a rate that changes silently would also silently change every cost limit.
 */

/** Setting for the instance currency (ISO 4217, default EUR). */
export const AI_COST_CURRENCY_KEY = 'ai.cost.currency';

const WAEHRUNG = /^[A-Z]{3}$/;

/** The currency in which the instance evaluates and limits its AI costs. */
export async function instanceCurrency(): Promise<string> {
  const v = await getInstanceSetting(AI_COST_CURRENCY_KEY);
  return v && WAEHRUNG.test(v) ? v : AI_COST_DEFAULT_CURRENCY;
}

const zahl = (v: unknown): number => (v == null ? 0 : Number(v));

// ── Preisliste ──────────────────────────────────────────────────────────────────────────────────

interface PreisZeile {
  id: number;
  connection_slug: string;
  model: string | null;
  input_per_million: string | number;
  output_per_million: string | number;
  currency: string;
  note: string | null;
  updated_at: string | Date | null;
  updated_by: string | null;
}

export interface AiPrice {
  id: number;
  /** `@<connection>/<model>` or `@<connection>` for the fallback. */
  modelRef: string;
  connectionSlug: string;
  /** `null` = fallback for every model of the connection. */
  model: string | null;
  inputPerMillion: number;
  outputPerMillion: number;
  currency: string;
  note: string | null;
  updatedAt: string | null;
  updatedBy: string | null;
}

const PREIS_SPALTEN = `id, connection_slug, model, input_per_million, output_per_million, currency,
                       note, updated_at, updated_by`;

function alsPreis(z: PreisZeile): AiPrice {
  return {
    id: z.id,
    modelRef: z.model ? formatModelRef(z.connection_slug, z.model) : `@${z.connection_slug}`,
    connectionSlug: z.connection_slug,
    model: z.model,
    inputPerMillion: zahl(z.input_per_million),
    outputPerMillion: zahl(z.output_per_million),
    currency: z.currency,
    note: z.note,
    updatedAt: z.updated_at == null ? null : new Date(z.updated_at).toISOString(),
    updatedBy: z.updated_by,
  };
}

/**
 * What a price costs: tokens times price per 1M. If the price has its own cache prices (a list
 * price, ADR 0275), cache tokens read and written count at those; otherwise like any input (the
 * maintained price list has only one input price — deliberately the cautious side).
 */
export function kostenAusPreis(
  p: Pick<AiPrice, 'inputPerMillion' | 'outputPerMillion'> &
    Pick<LlmListPrice, 'cacheReadPerMillion' | 'cacheWritePerMillion'>,
  inputTokens: number,
  outputTokens: number,
  cache: { gelesen?: number; geschrieben?: number } = {}
): number {
  const gelesen = p.cacheReadPerMillion !== undefined ? (cache.gelesen ?? 0) : 0;
  const geschrieben = p.cacheWritePerMillion !== undefined ? (cache.geschrieben ?? 0) : 0;
  const voll = Math.max(0, inputTokens - gelesen - geschrieben);
  return (
    (voll * p.inputPerMillion +
      gelesen * (p.cacheReadPerMillion ?? 0) +
      geschrieben * (p.cacheWritePerMillion ?? 0) +
      outputTokens * p.outputPerMillion) /
    1_000_000
  );
}

/**
 * The tier of a list price that applies to a request: above the threshold of `longPrompt` (prompt
 * length = all input tokens of the request, cache included — `inputTokens` of the usage record) the
 * whole request pays the higher prices.
 */
export function preisStufe(liste: LlmListPrice, inputTokens: number): LlmListPrice {
  const lang = liste.longPrompt;
  if (!lang || inputTokens <= lang.aboveInputTokens) return liste;
  return {
    inputPerMillion: lang.inputPerMillion,
    outputPerMillion: lang.outputPerMillion,
    ...(lang.cacheReadPerMillion !== undefined
      ? { cacheReadPerMillion: lang.cacheReadPerMillion }
      : {}),
    ...(lang.cacheWritePerMillion !== undefined
      ? { cacheWritePerMillion: lang.cacheWritePerMillion }
      : {}),
    currency: liste.currency,
    asOf: liste.asOf,
  };
}

/**
 * The published list price of a model (ADR 0275) — from the metadata of the driver type, via the
 * exact model ID or its beginning (`claude-haiku-4-5-20251001` → `claude-haiku-4-5`). The longest
 * matching beginning wins, so that `claude-opus-5-5` does not count as `claude-opus-5`.
 */
export function listenpreisFuer(
  providerType: string | undefined,
  model: string | null
): LlmListPrice | null {
  if (!providerType || !model) return null;
  const preise = getLlmProviderMeta(providerType)?.listPrices;
  if (!preise) return null;
  if (preise[model]) return preise[model];
  const treffer = Object.keys(preise)
    .filter((id) => model.startsWith(`${id}-`))
    .sort((a, b) => b.length - a.length)[0];
  return treffer ? (preise[treffer] ?? null) : null;
}

/**
 * The price for a model of a connection: that of the model, otherwise the fallback of the connection.
 * Without a model (connection without a default model) only the fallback applies.
 */
async function preisFuer(slug: string, model: string | null): Promise<AiPrice | null> {
  const { rows } = await pool.query<PreisZeile>(
    `SELECT ${PREIS_SPALTEN} FROM app.ai_price
      WHERE connection_slug = $1 AND (model = $2 OR model IS NULL)
      ORDER BY (model IS NULL)
      LIMIT 1`,
    [slug, model]
  );
  return rows[0] ? alsPreis(rows[0]) : null;
}

/** The cost of a call with its origin (`ai_usage.cost`/`currency`/`cost_source`). */
export interface AiCallCost {
  cost: number | null;
  currency: string | null;
  source: AiCostSource;
}

const KEINE: AiCallCost = { cost: null, currency: null, source: 'none' };

/**
 * The cost of a call at call time (ADR 0182) — for the counting point in `llm-client.ts`:
 *
 *  1. **The provider reported it** (OpenRouter): it always wins — it is the bill, the price list
 *     only an assumption about it. An amount without a currency does not count as a report (it
 *     would be comparable to nothing).
 *  2. **Otherwise the price list** times the tokens of the usage record — estimated ones too: the
 *     row then keeps carrying `estimated`, and the cost is only as good as the estimate.
 *  3. **Otherwise the provider's factory list price** (ADR 0275), if the driver type names one —
 *     a freshly added Anthropic connection would otherwise count nothing until prices are first
 *     maintained, and cost limits would not see it.
 *  4. **Otherwise none** — visible as “without price”, never as 0.
 *
 * Counting is fault tolerant: if the price lookup fails, the row is written without
 * cost (and can be recalculated later) instead of losing the usage record.
 */
export async function kostenErmitteln(
  usage: LlmUsage | undefined,
  connectionSlug: string,
  model: string | null,
  providerType?: string
): Promise<AiCallCost> {
  if (
    usage?.cost !== undefined &&
    Number.isFinite(usage.cost) &&
    usage.currency &&
    WAEHRUNG.test(usage.currency)
  ) {
    return { cost: usage.cost, currency: usage.currency, source: 'provider' };
  }
  let preis: AiPrice | null;
  try {
    preis = await preisFuer(connectionSlug, model);
  } catch (err) {
    logger.warn({ err }, 'ai_price: lookup failed, usage recorded without cost');
    return KEINE;
  }
  const cache = {
    ...(usage?.cachedInputTokens !== undefined ? { gelesen: usage.cachedInputTokens } : {}),
    ...(usage?.cacheWriteTokens !== undefined ? { geschrieben: usage.cacheWriteTokens } : {}),
  };
  if (preis) {
    return {
      cost: kostenAusPreis(preis, usage?.inputTokens ?? 0, usage?.outputTokens ?? 0),
      currency: preis.currency,
      source: 'price_list',
    };
  }
  const liste = listenpreisFuer(providerType, model);
  if (!liste) return KEINE;
  return {
    cost: kostenAusPreis(
      preisStufe(liste, usage?.inputTokens ?? 0),
      usage?.inputTokens ?? 0,
      usage?.outputTokens ?? 0,
      cache
    ),
    currency: liste.currency,
    source: 'price_list',
  };
}

export async function listAiPrices(): Promise<AiPrice[]> {
  const { rows } = await pool.query<PreisZeile>(
    `SELECT ${PREIS_SPALTEN} FROM app.ai_price ORDER BY connection_slug, model NULLS FIRST`
  );
  return rows.map(alsPreis);
}

export async function getAiPrice(id: number): Promise<AiPrice | null> {
  const { rows } = await pool.query<PreisZeile>(
    `SELECT ${PREIS_SPALTEN} FROM app.ai_price WHERE id = $1`,
    [id]
  );
  return rows[0] ? alsPreis(rows[0]) : null;
}

/** Connection and model from `@<connection>/<model>` — the way `ai_usage` keeps them separately. */
function bezug(modelRef: string): { slug: string; model: string | null } {
  const { slug, model } = parseModelRef(modelRef.trim());
  if (!slug) {
    throw new AppError(400, 'VALIDATION_ERROR', 'model must start with @<connection>');
  }
  return { slug, model: model ?? null };
}

function istDoppelt(err: unknown): boolean {
  return (err as { code?: string } | null)?.code === '23505';
}

const DOPPELT = () =>
  new AppError(409, 'CONFLICT', 'There is already a price for this connection and model');

export async function createAiPrice(input: AiPriceInput, by: string): Promise<AiPrice> {
  const { slug, model } = bezug(input.modelRef);
  try {
    const { rows } = await pool.query<PreisZeile>(
      `INSERT INTO app.ai_price (connection_slug, model, input_per_million, output_per_million,
                                 currency, note, created_by, updated_by)
       VALUES ($1, $2, $3, $4, $5, $6, $7, $7)
       RETURNING ${PREIS_SPALTEN}`,
      [
        slug,
        model,
        input.inputPerMillion,
        input.outputPerMillion,
        input.currency,
        input.note || null,
        by,
      ]
    );
    return alsPreis(rows[0] as PreisZeile);
  } catch (err) {
    if (istDoppelt(err)) throw DOPPELT();
    throw err;
  }
}

/**
 * Change a price. Affects only **future** calls: the cost of calls already counted is stored in
 * their row (snapshot) and stays as it was.
 */
export async function updateAiPrice(
  id: number,
  input: AiPriceInput,
  by: string
): Promise<AiPrice | null> {
  const { slug, model } = bezug(input.modelRef);
  try {
    const { rows } = await pool.query<PreisZeile>(
      `UPDATE app.ai_price
          SET connection_slug = $2, model = $3, input_per_million = $4, output_per_million = $5,
              currency = $6, note = $7, updated_at = now(), updated_by = $8
        WHERE id = $1
        RETURNING ${PREIS_SPALTEN}`,
      [
        id,
        slug,
        model,
        input.inputPerMillion,
        input.outputPerMillion,
        input.currency,
        input.note || null,
        by,
      ]
    );
    return rows[0] ? alsPreis(rows[0]) : null;
  } catch (err) {
    if (istDoppelt(err)) throw DOPPELT();
    throw err;
  }
}

export async function deleteAiPrice(id: number): Promise<AiPrice | null> {
  const { rows } = await pool.query<PreisZeile>(
    `DELETE FROM app.ai_price WHERE id = $1 RETURNING ${PREIS_SPALTEN}`,
    [id]
  );
  return rows[0] ? alsPreis(rows[0]) : null;
}

// ── Umrechnungskurse ────────────────────────────────────────────────────────────────────────────

export interface AiExchangeRate {
  /** 1 `from` = `rate` `to`. */
  from: string;
  to: string;
  rate: number;
  updatedAt: string | null;
  updatedBy: string | null;
}

interface KursZeile {
  from_currency: string;
  to_currency: string;
  rate: string | number;
  updated_at: string | Date | null;
  updated_by: string | null;
}

function alsKurs(z: KursZeile): AiExchangeRate {
  return {
    from: z.from_currency,
    to: z.to_currency,
    rate: zahl(z.rate),
    updatedAt: z.updated_at == null ? null : new Date(z.updated_at).toISOString(),
    updatedBy: z.updated_by,
  };
}

/** All maintained rates — including those whose target currency is no longer the instance currency. */
export async function listExchangeRates(): Promise<AiExchangeRate[]> {
  const { rows } = await pool.query<KursZeile>(
    `SELECT from_currency, to_currency, rate, updated_at, updated_by
       FROM app.ai_exchange_rate ORDER BY to_currency, from_currency`
  );
  return rows.map(alsKurs);
}

/** The rates into a target currency as `foreign currency → rate`. */
export function kurseNach(kurse: AiExchangeRate[], ziel: string): Map<string, number> {
  return new Map(kurse.filter((k) => k.to === ziel).map((k) => [k.from, k.rate]));
}

/** Sets (or replaces) the rate `1 from = rate to`; returns the previous one for the audit. */
export async function setExchangeRate(
  from: string,
  to: string,
  rate: number,
  by: string
): Promise<{ before: AiExchangeRate | null; after: AiExchangeRate }> {
  if (from === to) {
    throw new AppError(400, 'VALIDATION_ERROR', 'A rate needs two different currencies');
  }
  const vorher = await pool.query<KursZeile>(
    `SELECT from_currency, to_currency, rate, updated_at, updated_by
       FROM app.ai_exchange_rate WHERE from_currency = $1 AND to_currency = $2`,
    [from, to]
  );
  const { rows } = await pool.query<KursZeile>(
    `INSERT INTO app.ai_exchange_rate (from_currency, to_currency, rate, updated_at, updated_by)
     VALUES ($1, $2, $3, now(), $4)
     ON CONFLICT (from_currency, to_currency)
       DO UPDATE SET rate = EXCLUDED.rate, updated_at = now(), updated_by = EXCLUDED.updated_by
     RETURNING from_currency, to_currency, rate, updated_at, updated_by`,
    [from, to, rate, by]
  );
  return {
    before: vorher.rows[0] ? alsKurs(vorher.rows[0]) : null,
    after: alsKurs(rows[0] as KursZeile),
  };
}

export async function deleteExchangeRate(from: string, to: string): Promise<AiExchangeRate | null> {
  const { rows } = await pool.query<KursZeile>(
    `DELETE FROM app.ai_exchange_rate WHERE from_currency = $1 AND to_currency = $2
     RETURNING from_currency, to_currency, rate, updated_at, updated_by`,
    [from, to]
  );
  return rows[0] ? alsKurs(rows[0]) : null;
}

// ── Umrechnung ──────────────────────────────────────────────────────────────────────────────────

/** An amount in its currency. */
export interface AiCostAmount {
  currency: string;
  amount: number;
}

/** Amounts in the instance currency — and what could not be converted for lack of a rate. */
export interface AiConvertedCost {
  currency: string;
  amount: number;
  /** Amounts without a rate, in their currency. They are **not** in `amount` — not even as 0. */
  missing: AiCostAmount[];
}

/**
 * Convert amounts into the target currency (ADR 0182). The target currency itself counts 1:1, every
 * other one with its rate. **Without a rate** an amount stays separate (`missing`) — a silent 0
 * would let a euro limit overlook dollar costs without anyone noticing.
 *
 * Conversion uses the rate maintained **today**, not that of the day of the call: the provider's
 * bill (the stored amount) is the fact, the euro value a view of it.
 */
export function umrechnen(
  betraege: AiCostAmount[],
  ziel: string,
  kurse: Map<string, number>
): AiConvertedCost {
  let amount = 0;
  const missing = new Map<string, number>();
  for (const b of betraege) {
    if (b.currency === ziel) amount += b.amount;
    else {
      const kurs = kurse.get(b.currency);
      if (kurs !== undefined) amount += b.amount * kurs;
      else missing.set(b.currency, (missing.get(b.currency) ?? 0) + b.amount);
    }
  }
  return {
    currency: ziel,
    amount,
    missing: [...missing].map(([currency, betrag]) => ({ currency, amount: betrag })),
  };
}

// ── Recalculation for rows without cost ─────────────────────────────────────────────────────────

/**
 * The rows without cost, with the connection and model against which their price is looked up.
 *
 * Existing rows from `ai_run` (migration 153) carry no connection, but often the prefix in the model
 * (`@openrouter/openai/gpt-5`) — then that applies. Without either, the **default connection**
 * (`$1`) applies, the way `resolveLlm` resolves a model name without a prefix; the row is then
 * marked as “assumed”, and the preview shows that before anyone confirms.
 *
 * Only rows of the apps (ADR 0463): a run fetched from Core without a price had none in Core —
 * the apps' price list does not apply to it, its price belongs on the model in Core.
 */
const KANDIDATEN = `
  SELECT u.id, u.calls, u.input_tokens, u.output_tokens, u.estimated,
         CASE WHEN u.connection_slug IS NOT NULL THEN u.connection_slug
              WHEN u.model LIKE '@%' THEN NULLIF(split_part(substr(u.model, 2), '/', 1), '')
              ELSE $1::text END AS slug,
         CASE WHEN u.connection_slug IS NOT NULL THEN u.model
              WHEN u.model LIKE '@%/%' THEN NULLIF(substr(u.model, strpos(u.model, '/') + 1), '')
              WHEN u.model LIKE '@%' THEN NULL
              ELSE u.model END AS model,
         (u.connection_slug IS NULL AND COALESCE(u.model, '') NOT LIKE '@%') AS assumed
    FROM app.ai_usage u
   WHERE u.cost IS NULL AND u.source = 'apps'`;

/** The price of a candidate row or group: that of the model before the fallback. */
const PREIS_DAZU = (alias: string) => `
  LEFT JOIN LATERAL (
    SELECT p.id, p.model, p.input_per_million, p.output_per_million, p.currency
      FROM app.ai_price p
     WHERE p.connection_slug = ${alias}.slug AND (p.model = ${alias}.model OR p.model IS NULL)
     ORDER BY (p.model IS NULL)
     LIMIT 1) p ON true`;

export interface AiCostBackfillGroup {
  /** Connection against which the lookup runs; `null` if none is known. */
  connectionSlug: string | null;
  model: string | null;
  /** The connection was not in the row — the default connection applies. */
  connectionAssumed: boolean;
  rows: number;
  calls: number;
  inputTokens: number;
  outputTokens: number;
  /** At least one row has estimated tokens — its cost is only as good as the estimate. */
  estimated: boolean;
  /** The price that would apply; `null` = none maintained, the rows stay without cost. */
  price: {
    modelRef: string;
    fallback: boolean;
    inputPerMillion: number;
    outputPerMillion: number;
    currency: string;
  } | null;
  cost: number | null;
}

export interface AiCostBackfillPreview {
  defaultConnection: string | null;
  /** Rows without cost in total. */
  rows: number;
  /** Of those, with a price — exactly these would be changed by the execution. */
  pricedRows: number;
  costs: AiCostAmount[];
  groups: AiCostBackfillGroup[];
}

interface GruppenZeile {
  slug: string | null;
  model: string | null;
  assumed: boolean;
  row_count: string | number;
  calls: string | number | null;
  input_tokens: string | number | null;
  output_tokens: string | number | null;
  estimated: boolean;
  price_id: number | null;
  price_model: string | null;
  input_per_million: string | number | null;
  output_per_million: string | number | null;
  currency: string | null;
  cost: string | number | null;
}

function summeJeWaehrung(eintraege: Array<{ currency: string; amount: number }>): AiCostAmount[] {
  const je = new Map<string, number>();
  for (const e of eintraege) je.set(e.currency, (je.get(e.currency) ?? 0) + e.amount);
  return [...je].map(([currency, amount]) => ({ currency, amount }));
}

async function standardVerbindung(): Promise<string | null> {
  return (await getInstanceSetting(AI_DEFAULT_CONNECTION_KEY)) || null;
}

/**
 * The preview of the recalculation: what would be executed — per connection and model the rows
 * without cost, the price that would apply, and the amount. **Changes nothing.**
 */
export async function previewCostBackfill(): Promise<AiCostBackfillPreview> {
  const standard = await standardVerbindung();
  const { rows } = await pool.query<GruppenZeile>(
    `WITH k AS (${KANDIDATEN}),
          g AS (
            SELECT slug, model, assumed, COUNT(*) AS row_count, SUM(calls) AS calls,
                   SUM(input_tokens) AS input_tokens, SUM(output_tokens) AS output_tokens,
                   bool_or(estimated) AS estimated
              FROM k GROUP BY slug, model, assumed)
     SELECT g.*, p.id AS price_id, p.model AS price_model, p.input_per_million,
            p.output_per_million, p.currency,
            CASE WHEN p.id IS NULL THEN NULL
                 ELSE (g.input_tokens * p.input_per_million
                       + g.output_tokens * p.output_per_million) / 1000000 END AS cost
       FROM g ${PREIS_DAZU('g')}
      ORDER BY g.input_tokens + g.output_tokens DESC`,
    [standard]
  );
  const groups: AiCostBackfillGroup[] = rows.map((z) => ({
    connectionSlug: z.slug,
    model: z.model,
    connectionAssumed: z.assumed,
    rows: zahl(z.row_count),
    calls: zahl(z.calls),
    inputTokens: zahl(z.input_tokens),
    outputTokens: zahl(z.output_tokens),
    estimated: z.estimated,
    price:
      z.price_id != null && z.slug && z.currency
        ? {
            modelRef: z.price_model ? formatModelRef(z.slug, z.price_model) : `@${z.slug}`,
            fallback: z.price_model == null,
            inputPerMillion: zahl(z.input_per_million),
            outputPerMillion: zahl(z.output_per_million),
            currency: z.currency,
          }
        : null,
    cost: z.cost == null ? null : zahl(z.cost),
  }));
  return {
    defaultConnection: standard,
    rows: groups.reduce((n, g) => n + g.rows, 0),
    pricedRows: groups.reduce((n, g) => n + (g.price ? g.rows : 0), 0),
    costs: summeJeWaehrung(
      groups.flatMap((g) =>
        g.price && g.cost != null ? [{ currency: g.price.currency, amount: g.cost }] : []
      )
    ),
    groups,
  };
}

/**
 * Execute the recalculation — **only for rows without cost** (`cost IS NULL`, checked again in the
 * `UPDATE`: a row that received a cost between preview and execution stays untouched).
 * It never changes rows with cost — reported or taken from the price list at call time; so a second
 * run has no effect, except for rows for which a price has been maintained in the meantime.
 * One statement, so all or nothing. The route writes the audit.
 */
export async function runCostBackfill(): Promise<{ rows: number; costs: AiCostAmount[] }> {
  const standard = await standardVerbindung();
  const { rows } = await pool.query<{
    currency: string;
    row_count: string | number;
    cost: string | number | null;
  }>(
    `WITH k AS (${KANDIDATEN}),
          z AS (
            SELECT k.id, p.input_per_million, p.output_per_million, p.currency
              FROM k ${PREIS_DAZU('k')}
             WHERE p.id IS NOT NULL),
          upd AS (
            UPDATE app.ai_usage u
               SET cost = (u.input_tokens * z.input_per_million
                           + u.output_tokens * z.output_per_million) / 1000000,
                   currency = z.currency,
                   cost_source = 'price_list'
              FROM z
             WHERE u.id = z.id AND u.cost IS NULL
            RETURNING u.cost, u.currency)
     SELECT currency, COUNT(*) AS row_count, SUM(cost) AS cost FROM upd GROUP BY currency`,
    [standard]
  );
  return {
    rows: rows.reduce((n, r) => n + zahl(r.row_count), 0),
    costs: rows.map((r) => ({ currency: r.currency, amount: zahl(r.cost) })),
  };
}
