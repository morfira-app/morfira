import type { AiCostSource } from '@morfira/zod-schemas';
import type { DataLocation } from '@morfira/builder-shared';
import { pool } from '../../db/pool.js';
import { logger } from '../../logger.js';
import { getInstanceSetting } from '../instance-settings.js';
import { currentRequestId } from '../request-context.js';
import { aktuellerWorkflowLauf } from '../records/daten-lauf.js';
import { currentCostBearer } from './cost-bearer.js';
import type { AiUsageKind } from './cost-bearer.js';
import { findCoreConnection } from './core-status.js';
import { letzterCoreKostenStand, type CoreKostenStand } from './core-kosten.js';
import { listLlmConnections } from './llm-connections.js';
import type { PiiNachweis } from './pii-schutz.js';
import {
  instanceCurrency,
  kurseNach,
  listExchangeRates,
  umrechnen,
  type AiConvertedCost,
} from './ai-cost.js';

/**
 * The AI usage record (ADR 0180, migration 153): **one row per model call** in
 * `app.ai_usage`, written by exactly one place — the facade `llm-client.ts`.
 *
 * Why a table of its own and not another `ai_run` row per call: `ai_run` is the **bracket**
 * around a run (ADR 0120) — a build agent run is one row with fourteen turns, tool history and
 * checkpoint. If every turn additionally wrote an `ai_run` row of its own, the same tokens would
 * be in the same table twice, and every sum would have to know which rows to leave out. Here every
 * call counts exactly once; `run_id` points to the bracket if there is one. The tokens in `ai_run`
 * and in the assistant audit remain the **explanation** of a run — counting happens only here.
 *
 * **No wording** (ADR 0102/0176): bearer, app, kind, model, tokens, cost, duration — never prompt
 * or response. The measuring mode of PII protection (ADR 0186) books only **counts** per type here.
 *
 * Fault tolerant like any log (audit S-14): if writing fails, the response stays; the error is
 * counted and shown in the operations panel.
 */

export interface AiUsageRecord {
  bearer: string;
  appId: number | null;
  kind: AiUsageKind;
  runId: number | null;
  actionId: number | null;
  workflowId: number | null;
  model: string | null;
  connectionSlug: string | null;
  inputTokens: number;
  outputTokens: number;
  /** Numbers from characters / 4 instead of from the provider. */
  estimated: boolean;
  cost: number | null;
  currency: string | null;
  /** Where the cost comes from (ADR 0182): provider, price list, or none. */
  costSource: AiCostSource;
  durationMs: number;
  ok: boolean;
  /** Error code of the call (`AI_TIMEOUT`, …) — never the text, which could quote inputs. */
  errorCode: string | null;
  /** Does the connection leave the house? (ADR 0186) */
  dataLocation: DataLocation;
  /**
   * PII protection (ADR 0186, 0255): applied action, count per type, files, completeness —
   * never values. `null` = not inspected (local connection or action `off`).
   */
  pii: PiiNachweis | null;
  /**
   * Did the call go to the connection to Core (`istCoreVerbindung`)? Then the ID traveled along, and
   * “Runs” may jump into Core (ADR 0466). If the field is missing: no.
   */
  anCore?: boolean;
}

let failedWrites = 0;

/** How often writing a usage record has failed (operations metric). */
export function aiUsageWriteFailures(): number {
  return failedWrites;
}

/** For tests only. */
export function resetAiUsageWriteFailures(): void {
  failedWrites = 0;
}

/**
 * The estimate when the provider reports nothing: four characters per token. Rough — rather too
 * low for German text, too high for code —, but a labeled estimate is worth more than a
 * zero that looks like “nothing consumed”.
 */
export function estimateTokens(chars: number): number {
  return chars > 0 ? Math.ceil(chars / 4) : 0;
}

/** Writes a usage row. Never throws. */
export async function recordAiUsage(r: AiUsageRecord): Promise<void> {
  try {
    await pool.query(
      `INSERT INTO app.ai_usage
         (bearer, app_id, kind, run_id, action_id, workflow_id, model, connection_slug,
          input_tokens, output_tokens, estimated, cost, currency, duration_ms, ok, error_code,
          request_id, cost_source, data_location, pii_mode, pii_counts, pii_files, pii_incomplete,
          workflow_run_id, action_run_id, an_core)
       VALUES ($1, $2, $3, $4, $5, $6, $7, $8, $9, $10, $11, $12, $13, $14, $15, $16, $17, $18,
               $19, $20, $21, $22, $23, $24, $25, $26)`,
      [
        r.bearer.slice(0, 200),
        r.appId,
        r.kind,
        r.runId,
        r.actionId,
        r.workflowId,
        r.model,
        r.connectionSlug,
        Math.max(0, Math.round(r.inputTokens)),
        Math.max(0, Math.round(r.outputTokens)),
        r.estimated,
        r.cost,
        r.currency,
        Math.max(0, Math.round(r.durationMs)),
        r.ok,
        r.errorCode,
        currentRequestId() ?? null,
        // Origin and amount belong together (CHECK in migration 155): never “provider” without an amount.
        r.cost === null ? 'none' : r.costSource,
        r.dataLocation,
        // The applied action (ADR 0255; CHECK in migration 190).
        r.pii ? r.pii.mode : null,
        r.pii?.counts ? JSON.stringify(r.pii.counts) : null,
        r.pii ? r.pii.files : null,
        r.pii?.incomplete === true,
        // The run the call counts toward (ADR 0466): the workflow run from its context (also
        // via a called action, like history W3), the action run from the cost bearer.
        aktuellerWorkflowLauf() ?? null,
        currentCostBearer()?.actionRunId ?? null,
        r.anCore === true,
      ]
    );
  } catch (err) {
    failedWrites += 1;
    logger.warn({ err }, 'ai_usage: write failed');
  }
}

// ── Auswertung (Phase 2: Sicht) ─────────────────────────────────────────────────────────────

/**
 * The “day” is the calendar day of the instance, not the UTC day of the database: at
 * 01:30 German time it is still yesterday in UTC. Default `Europe/Berlin`, overridable through
 * the instance setting; an unknown name silently falls back to the default instead of letting the
 * evaluation fail.
 */
export const AI_USAGE_TIMEZONE_KEY = 'ai.usage.timezone';
export const AI_USAGE_DEFAULT_TIMEZONE = 'Europe/Berlin';
/** How far back the view reaches — today included. */
export const AI_USAGE_DAYS = 30;
const TOP_N = 10;

/**
 * Is `name` a named time zone that Node **and** PostgreSQL understand the same way? Only names of
 * the IANA database (`Europe/Berlin`, `UTC`, `Etc/GMT+1`) — no bare offsets: Node takes
 * `+03:00` as UTC+3, PostgreSQL reads the same string as a POSIX specification with reversed
 * sign, i.e. UTC−3 (ADR 0181). The quota's day would begin six hours off.
 */
export function isTimezoneName(name: string): boolean {
  if (!/^[A-Za-z][A-Za-z0-9_+-]*(\/[A-Za-z0-9_+-]+)*$/.test(name)) return false;
  try {
    new Intl.DateTimeFormat('en', { timeZone: name });
    return true;
  } catch {
    return false;
  }
}

export function validTimezone(name: string | null | undefined): string {
  return name && isTimezoneName(name) ? name : AI_USAGE_DEFAULT_TIMEZONE;
}

export interface AiUsageCost {
  currency: string;
  amount: number;
}

/** Tokens per origin of the cost — the share for which an amount is established (ADR 0182). */
export type AiUsageSourceTokens = Record<AiCostSource, number>;

export interface AiUsageBucket {
  key: string;
  label: string;
  calls: number;
  inputTokens: number;
  outputTokens: number;
  /** Tokens from estimated rows — the share that no provider vouched for. */
  estimatedTokens: number;
  /** Cost per currency, as stored (provider currency or currency of the price). */
  costs: AiUsageCost[];
  /** The same cost in the instance currency; without a rate separate in `missing` (ADR 0182). */
  converted: AiConvertedCost;
  /** Tokens per origin: priced by the provider, from the price list, without price. */
  sourceTokens: AiUsageSourceTokens;
  today: {
    calls: number;
    inputTokens: number;
    outputTokens: number;
    costs: AiUsageCost[];
    converted: AiConvertedCost;
  };
}

export interface AiUsageDay {
  day: string;
  calls: number;
  inputTokens: number;
  outputTokens: number;
}

export interface AiUsageOverview {
  timezone: string;
  /** The instance currency `converted` calculates into (`ai.cost.currency`, default EUR). */
  currency: string;
  /**
   * Currencies in which cost arose in the period but for which no rate into the instance currency
   * is maintained. A cost limit in the instance currency does not see this cost (ADR 0182).
   */
  missingRates: string[];
  days: number;
  total: AiUsageBucket;
  byApp: AiUsageBucket[];
  byBearer: AiUsageBucket[];
  byKind: AiUsageBucket[];
  byModel: AiUsageBucket[];
  /**
   * The total by origin (ADR 0463): `apps` — what Morfira counted (including every call via
   * Core), `core` — Core's own runs, fetched. Together it is `total`, no call
   * twice.
   */
  bySource: AiUsageBucket[];
  /** Broken down by origin: `apps|<kind>` or `core|<cost bearer>` (for expanding). */
  bySourceDetail: AiUsageBucket[];
  /** State of the fetch from Core — `no-core`: no connection, nothing is missing. */
  core: CoreKostenStand;
  daily: AiUsageDay[];
  /** Failed write attempts since the start — the view is then incomplete. */
  writeFailures: number;
}

// The boundaries are built in SQL, with the time zone as parameter `$1`: to the planner the
// expression is a fixed value, so the index on `created_at` (migration 153, spike V2) applies.
const HEUTE = `(date_trunc('day', now() AT TIME ZONE $1) AT TIME ZONE $1)`;
const VON = `((date_trunc('day', now() AT TIME ZONE $1) - interval '${AI_USAGE_DAYS - 1} days') AT TIME ZONE $1)`;
/** The same boundaries for the PII report (`ai-pii-sicht.ts`) — one day, one calculation. */
export { HEUTE as AI_USAGE_HEUTE_SQL, VON as AI_USAGE_VON_SQL };

/** The groupings of the view. Expressions are code, not input — they may go into the SQL. */
const DIMENSIONEN = {
  total: { key: `'all'`, label: `'all'`, join: '' },
  app: {
    key: `COALESCE(u.app_id::text, '')`,
    label: `COALESCE(a.name, '')`,
    join: 'LEFT JOIN app.application a ON a.id = u.app_id',
  },
  bearer: { key: 'u.bearer', label: 'u.bearer', join: '' },
  kind: { key: 'u.kind', label: 'u.kind', join: '' },
  source: { key: 'u.source', label: 'u.source', join: '' },
  // Morfira by kind (build assistant, chat, …), Core by cost bearer (heartbeat per agent, MCP access).
  sourceDetail: {
    key: `u.source || '|' || CASE WHEN u.source = 'core' THEN u.bearer ELSE u.kind END`,
    label: `CASE WHEN u.source = 'core' THEN u.bearer ELSE u.kind END`,
    join: '',
  },
  model: {
    key: `CASE WHEN u.connection_slug IS NULL THEN COALESCE(u.model, '')
               ELSE '@' || u.connection_slug || '/' || COALESCE(u.model, '') END`,
    label: `CASE WHEN u.connection_slug IS NULL THEN COALESCE(u.model, '')
                 ELSE '@' || u.connection_slug || '/' || COALESCE(u.model, '') END`,
    join: '',
  },
} as const;
type Dimension = keyof typeof DIMENSIONEN;

interface GruppenZeile {
  key: string;
  label: string;
  currency: string | null;
  /** Missing only in rows before migration 155 — then “without price”. */
  cost_source?: AiCostSource | null;
  calls: string | number | null;
  input_tokens: string | number | null;
  output_tokens: string | number | null;
  estimated_tokens: string | number | null;
  cost: string | number | null;
  today_calls: string | number | null;
  today_input: string | number | null;
  today_output: string | number | null;
  today_cost: string | number | null;
}

const zahl = (v: unknown): number => (v == null ? 0 : Number(v));

async function gruppiert(dim: Dimension, tz: string): Promise<AiUsageBucket[]> {
  const d = DIMENSIONEN[dim];
  const { rows } = await pool.query<GruppenZeile>(
    `SELECT ${d.key} AS key, ${d.label} AS label, u.currency, u.cost_source,
            SUM(u.calls) AS calls,
            SUM(u.input_tokens) AS input_tokens,
            SUM(u.output_tokens) AS output_tokens,
            SUM(u.input_tokens + u.output_tokens) FILTER (WHERE u.estimated) AS estimated_tokens,
            SUM(u.cost) AS cost,
            SUM(u.calls) FILTER (WHERE u.created_at >= ${HEUTE}) AS today_calls,
            SUM(u.input_tokens) FILTER (WHERE u.created_at >= ${HEUTE}) AS today_input,
            SUM(u.output_tokens) FILTER (WHERE u.created_at >= ${HEUTE}) AS today_output,
            SUM(u.cost) FILTER (WHERE u.created_at >= ${HEUTE}) AS today_cost
       FROM app.ai_usage u ${d.join}
      WHERE u.created_at >= ${VON}
      GROUP BY 1, 2, u.currency, u.cost_source`,
    [tz]
  );
  return falten(rows);
}

const KEIN_BETRAG = (): AiConvertedCost => ({ currency: '', amount: 0, missing: [] });

function neuerEimer(key: string, label: string): AiUsageBucket {
  return {
    key,
    label,
    calls: 0,
    inputTokens: 0,
    outputTokens: 0,
    estimatedTokens: 0,
    costs: [],
    converted: KEIN_BETRAG(),
    sourceTokens: { provider: 0, price_list: 0, none: 0 },
    today: { calls: 0, inputTokens: 0, outputTokens: 0, costs: [], converted: KEIN_BETRAG() },
  };
}

function kostenDazu(liste: AiUsageCost[], currency: string, amount: number): void {
  const da = liste.find((c) => c.currency === currency);
  if (da) da.amount += amount;
  else liste.push({ currency, amount });
}

/**
 * One row per key, currency **and origin** into one per key: tokens are added,
 * cost stays separate per currency (converted afterwards, with a rate — ADR 0182), and the tokens
 * of each origin give the share “provider / price list / without price”.
 */
function falten(rows: GruppenZeile[]): AiUsageBucket[] {
  const je = new Map<string, AiUsageBucket>();
  for (const r of rows) {
    const key = String(r.key ?? '');
    const b = je.get(key) ?? neuerEimer(key, String(r.label ?? ''));
    const ein = zahl(r.input_tokens);
    const aus = zahl(r.output_tokens);
    b.calls += zahl(r.calls);
    b.inputTokens += ein;
    b.outputTokens += aus;
    b.estimatedTokens += zahl(r.estimated_tokens);
    b.sourceTokens[r.cost_source ?? 'none'] += ein + aus;
    b.today.calls += zahl(r.today_calls);
    b.today.inputTokens += zahl(r.today_input);
    b.today.outputTokens += zahl(r.today_output);
    if (r.currency && r.cost != null) kostenDazu(b.costs, r.currency, zahl(r.cost));
    if (r.currency && r.today_cost != null) {
      kostenDazu(b.today.costs, r.currency, zahl(r.today_cost));
    }
    je.set(key, b);
  }
  return [...je.values()].sort(
    (x, y) => y.inputTokens + y.outputTokens - (x.inputTokens + x.outputTokens)
  );
}

/** The cost of a bucket in the instance currency — for the period and for today. */
function umgerechnet(b: AiUsageBucket, ziel: string, kurse: Map<string, number>): AiUsageBucket {
  b.converted = umrechnen(b.costs, ziel, kurse);
  b.today.converted = umrechnen(b.today.costs, ziel, kurse);
  return b;
}

async function tagesverlauf(tz: string): Promise<AiUsageDay[]> {
  // Every day is there, even an empty one — a history with gaps would look like one without days of rest.
  const { rows } = await pool.query<{
    day: string;
    calls: string | number | null;
    input_tokens: string | number | null;
    output_tokens: string | number | null;
  }>(
    `SELECT to_char(d, 'YYYY-MM-DD') AS day,
            COALESCE(SUM(u.calls), 0) AS calls,
            COALESCE(SUM(u.input_tokens), 0) AS input_tokens,
            COALESCE(SUM(u.output_tokens), 0) AS output_tokens
       FROM generate_series(
              date_trunc('day', now() AT TIME ZONE $1) - interval '${AI_USAGE_DAYS - 1} days',
              date_trunc('day', now() AT TIME ZONE $1),
              interval '1 day') AS d
       LEFT JOIN app.ai_usage u
         ON u.created_at >= (d AT TIME ZONE $1)
        AND u.created_at < ((d + interval '1 day') AT TIME ZONE $1)
      GROUP BY d
      ORDER BY d`,
    [tz]
  );
  return rows.map((r) => ({
    day: r.day,
    calls: zahl(r.calls),
    inputTokens: zahl(r.input_tokens),
    outputTokens: zahl(r.output_tokens),
  }));
}

/**
 * The “AI usage” view in the operations panel: today and the last 30 days, in total and per app,
 * cost bearer, kind and model, plus the daily history. For admins only — the route sits behind
 * `requireAdmin`, because the cost bearers are user names.
 *
 * Cost appears twice: per currency as stored, and converted into the instance currency with
 * the maintained rate (ADR 0182). What has no rate stays visible in `converted.missing` and in
 * `missingRates` — it is not added.
 */
export async function getAiUsageOverview(): Promise<AiUsageOverview> {
  const tz = validTimezone(await getInstanceSetting(AI_USAGE_TIMEZONE_KEY));
  const [
    total,
    byApp,
    byBearer,
    byKind,
    byModel,
    bySource,
    bySourceDetail,
    daily,
    waehrung,
    kurse,
    core,
  ] = await Promise.all([
    gruppiert('total', tz),
    gruppiert('app', tz),
    gruppiert('bearer', tz),
    gruppiert('kind', tz),
    gruppiert('model', tz),
    gruppiert('source', tz),
    gruppiert('sourceDetail', tz),
    tagesverlauf(tz),
    instanceCurrency(),
    listExchangeRates(),
    coreKostenStand(),
  ]);
  const nach = kurseNach(kurse, waehrung);
  const um = (liste: AiUsageBucket[]) => liste.map((b) => umgerechnet(b, waehrung, nach));
  const gesamt = umgerechnet(total[0] ?? neuerEimer('all', 'all'), waehrung, nach);
  return {
    timezone: tz,
    currency: waehrung,
    missingRates: gesamt.converted.missing.map((m) => m.currency).sort(),
    days: AI_USAGE_DAYS,
    total: gesamt,
    byApp: um(byApp.slice(0, TOP_N)),
    byBearer: um(byBearer.slice(0, TOP_N)),
    byKind: um(byKind),
    byModel: um(byModel.slice(0, TOP_N)),
    bySource: um(bySource),
    bySourceDetail: um(bySourceDetail),
    core,
    daily,
    writeFailures: failedWrites,
  };
}

/**
 * The state of the fetch from Core for the view: the last pass — or, as long as none has run since
 * the start, whether there is a Core at all (`pending` means: coming shortly). Never throws.
 */
async function coreKostenStand(): Promise<CoreKostenStand> {
  const letzter = letzterCoreKostenStand();
  if (letzter) return letzter;
  try {
    const core = findCoreConnection(await listLlmConnections(null, { activeOnly: true }));
    return core ? { kind: 'pending', connection: core.name } : { kind: 'no-core' };
  } catch {
    return { kind: 'no-core' };
  }
}
