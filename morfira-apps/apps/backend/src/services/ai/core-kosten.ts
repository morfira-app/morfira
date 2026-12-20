import { AI_USAGE_CORE_KIND } from '@morfira/zod-schemas';

import { pool } from '../../db/pool.js';
import { logger } from '../../logger.js';
import { alsBetrieb } from '../betrieb-nachweis.js';
import { findCoreConnection } from './core-status.js';
import { buildProviderConfig, listLlmConnections } from './llm-connections.js';

/**
 * **Core's own runs in Morfira's counting point** (ADR 0463, Core ADR-071: Apps counts leading,
 * Core reports in addition).
 *
 * Every call via `llm-client.ts` is already in `ai_usage` — also one via Core; Core books it
 * with the origin `apps` (header `X-Morfira-Usage`) and does **not** hand it out here. What
 * Core triggers itself — heartbeats of its agents, foreign MCP accesses, internal calls, the
 * administration —, this fetch collects via `GET {baseUrl}/morfira/usage`: the same path and the same
 * key as the commissioning status (`core-status.ts`, `act_as`), no new secret.
 *
 * - **Idempotent:** every booking carries its ID in Core (`core_booking_id`, unique, migration 272);
 *   a second fetch of the same booking creates nothing (`ON CONFLICT DO NOTHING`).
 * - **The mark is the table:** the most recent fetched row (timestamp with microseconds + ID).
 *   Without it the fetch starts at the beginning of the view ({@link ANFANG_TAGE} days) — nobody
 *   shows anything older anyway.
 * - **Without Core, or with Core unreachable, nothing happens** — no error, no alarm (the
 *   outage is reported by the operations alarm, ADR 0460); the view says that Core's runs are missing.
 * - **Nothing is blocked:** the rows have happened and are limited by Core (its budgets, E1); the
 *   rules of the AI quota count only `source = 'apps'` (`ai-budget.ts`).
 */

/** How often the ticker fetches. The costs are no alarm — five minutes suffice. */
export const ABHOL_INTERVALL_MS = 5 * 60_000;
/** At most this many pages per pass — a long backlog is fetched over several passes. */
const SEITEN_JE_DURCHGANG = 20;
const SEITE = 500;
/** How far back the first fetch reaches — as far as the view (`AI_USAGE_DAYS`). */
export const ANFANG_TAGE = 30;
const TIMEOUT_MS = 10_000;

/** A booking as Core hands it out (`usage.ExportedBooking.as_dict`). */
export interface CoreBuchung {
  id: string;
  created_at: string;
  source: string;
  type: string;
  name: string | null;
  model: string | null;
  tokens_in: number;
  tokens_out: number;
  cost: number | null;
  ok: boolean;
  request_id: string | null;
}

export type CoreKostenStand =
  | { kind: 'no-core' }
  | { kind: 'pending'; connection: string }
  | { kind: 'unreachable'; connection: string; reason: string; at: string }
  | { kind: 'outdated'; connection: string; at: string }
  | { kind: 'ok'; connection: string; at: string; imported: number };

let letzterStand: CoreKostenStand | null = null;

/** The state of the last fetch — `null` as long as none has run since the start. */
export function letzterCoreKostenStand(): CoreKostenStand | null {
  return letzterStand;
}

/** For tests only. */
export function resetCoreKostenStand(): void {
  letzterStand = null;
}

/**
 * Pure: the cost bearer of a Core booking — `core:<origin>`, for the heartbeat with the agent
 * (`core:heartbeat:buchhalter`): which agent consumes money is the real question there. An
 * MCP access is already in the origin (`core:mcp:claude`).
 */
export function coreTraeger(b: Pick<CoreBuchung, 'source' | 'type' | 'name'>): string {
  const basis = `core:${b.source}`;
  return b.source === 'heartbeat' && b.type === 'agent' && b.name ? `${basis}:${b.name}` : basis;
}

const isRecord = (v: unknown): v is Record<string, unknown> =>
  typeof v === 'object' && v !== null && !Array.isArray(v);

/** Pure: a booking from the response — `null` if it looks foreign (then it is left out). */
export function parseCoreBuchung(raw: unknown): CoreBuchung | null {
  if (!isRecord(raw)) return null;
  const { id, created_at: at, source } = raw;
  if (typeof id !== 'string' || !id || typeof at !== 'string' || typeof source !== 'string') {
    return null;
  }
  // Core must never deliver a booking from Morfira — if it does, it would count twice.
  if (source === 'apps' || Number.isNaN(Date.parse(at))) return null;
  const zahl = (v: unknown) => (typeof v === 'number' && Number.isFinite(v) ? v : 0);
  return {
    id: id.slice(0, 200),
    created_at: at,
    source: source.slice(0, 120),
    type: typeof raw['type'] === 'string' ? raw['type'] : 'gateway',
    name: typeof raw['name'] === 'string' ? raw['name'] : null,
    model: typeof raw['model'] === 'string' ? raw['model'] : null,
    tokens_in: Math.max(0, Math.round(zahl(raw['tokens_in']))),
    tokens_out: Math.max(0, Math.round(zahl(raw['tokens_out']))),
    cost: typeof raw['cost'] === 'number' && Number.isFinite(raw['cost']) ? raw['cost'] : null,
    ok: raw['ok'] !== false,
    request_id: typeof raw['request_id'] === 'string' ? raw['request_id'].slice(0, 64) : null,
  };
}

/** The mark: the most recent fetched row, with microseconds (a `Date` in Node would have only ms). */
async function marke(): Promise<string> {
  const { rows } = await pool.query<{ at: string; id: string }>(
    `SELECT to_char(created_at AT TIME ZONE 'UTC', 'YYYY-MM-DD"T"HH24:MI:SS.US"+00:00"') AS at,
            core_booking_id AS id
       FROM app.ai_usage
      WHERE source = 'core'
      ORDER BY created_at DESC, core_booking_id DESC
      LIMIT 1`
  );
  const letzte = rows[0];
  if (letzte) return `${letzte.at}|${letzte.id}`;
  return `${new Date(Date.now() - ANFANG_TAGE * 86_400_000).toISOString()}|`;
}

/** Create a page of bookings — one statement, each booking at most once. Returns the number of new ones. */
export async function buchungenAnlegen(
  buchungen: CoreBuchung[],
  waehrung: string
): Promise<number> {
  if (buchungen.length === 0) return 0;
  const zeilen = buchungen.map((b) => ({
    created_at: b.created_at,
    bearer: coreTraeger(b).slice(0, 200),
    model: b.model,
    input_tokens: b.tokens_in,
    output_tokens: b.tokens_out,
    cost: b.cost,
    // Origin and amount belong together (CHECK in migration 155): without an amount “without price”.
    currency: b.cost === null ? null : waehrung,
    cost_source: b.cost === null ? 'none' : 'provider',
    ok: b.ok,
    request_id: b.request_id,
    core_booking_id: b.id,
  }));
  const res = await pool.query(
    `INSERT INTO app.ai_usage
       (created_at, bearer, app_id, kind, model, connection_slug, input_tokens, output_tokens,
        estimated, cost, currency, cost_source, ok, request_id, source, core_booking_id)
     SELECT z.created_at, z.bearer, NULL, $2, z.model, NULL, z.input_tokens, z.output_tokens,
            false, z.cost, z.currency, z.cost_source, z.ok, z.request_id, 'core', z.core_booking_id
       FROM jsonb_to_recordset($1::jsonb) AS z(
              created_at timestamptz, bearer text, model text, input_tokens int,
              output_tokens int, cost numeric, currency text, cost_source text, ok boolean,
              request_id text, core_booking_id text)
     ON CONFLICT (core_booking_id) WHERE core_booking_id IS NOT NULL DO NOTHING`,
    [JSON.stringify(zeilen), AI_USAGE_CORE_KIND]
  );
  return res.rowCount ?? 0;
}

const WAEHRUNG = /^[A-Z]{3}$/;

/**
 * One pass: fetch pages until Core has nothing more or {@link SEITEN_JE_DURCHGANG} are
 * reached. **Never throws** — the result is the state the view shows.
 */
export async function holeCoreKosten(fetchImpl: typeof fetch = fetch): Promise<CoreKostenStand> {
  const at = new Date().toISOString();
  let stand: CoreKostenStand;
  try {
    stand = await durchgang(fetchImpl, at);
  } catch (err) {
    logger.warn({ err }, 'ki-kosten: Abholung beim Core gescheitert');
    const core = findCoreConnection(
      await listLlmConnections(null, { activeOnly: true }).catch(() => [])
    );
    stand = core
      ? { kind: 'unreachable', connection: core.name, reason: 'internal error', at }
      : { kind: 'no-core' };
  }
  letzterStand = stand;
  return stand;
}

async function durchgang(fetchImpl: typeof fetch, at: string): Promise<CoreKostenStand> {
  const core = findCoreConnection(await listLlmConnections(null, { activeOnly: true }));
  if (!core) return { kind: 'no-core' };
  const cfg = await buildProviderConfig(core);
  if (!cfg.baseUrl) {
    return { kind: 'unreachable', connection: core.name, reason: 'no base URL', at };
  }
  const basis = cfg.baseUrl.replace(/\/$/, '');
  let neu = 0;
  let nach = await marke();
  for (let seite = 0; seite < SEITEN_JE_DURCHGANG; seite++) {
    const controller = new AbortController();
    const timer = setTimeout(() => controller.abort(), TIMEOUT_MS);
    let res: Response;
    try {
      const url = `${basis}/morfira/usage?limit=${SEITE}&after=${encodeURIComponent(nach)}`;
      res = await fetchImpl(url, {
        headers: cfg.apiKey ? { Authorization: `Bearer ${cfg.apiKey}` } : {},
        signal: controller.signal,
      });
    } catch (err) {
      const reason = controller.signal.aborted
        ? 'timeout'
        : err instanceof Error
          ? err.message
          : 'request failed';
      return { kind: 'unreachable', connection: core.name, reason, at };
    } finally {
      clearTimeout(timer);
    }
    // A Core before ADR-071 does not know the endpoint: no error, just nothing to fetch.
    if (res.status === 404) return { kind: 'outdated', connection: core.name, at };
    if (!res.ok) {
      return { kind: 'unreachable', connection: core.name, reason: `HTTP ${res.status}`, at };
    }
    const body = (await res.json()) as unknown;
    if (!isRecord(body) || !Array.isArray(body['bookings'])) {
      return { kind: 'unreachable', connection: core.name, reason: 'unexpected answer', at };
    }
    const waehrung =
      typeof body['currency'] === 'string' && WAEHRUNG.test(body['currency'])
        ? body['currency']
        : 'EUR';
    const buchungen = body['bookings']
      .map(parseCoreBuchung)
      .filter((b): b is CoreBuchung => b !== null);
    neu += await buchungenAnlegen(buchungen, waehrung);
    const naechste = typeof body['next'] === 'string' && body['next'] ? body['next'] : nach;
    if (body['more'] !== true || naechste === nach) break;
    nach = naechste;
  }
  return { kind: 'ok', connection: core.name, at, imported: neu };
}

let ticker: ReturnType<typeof setInterval> | null = null;
let start: ReturnType<typeof setTimeout> | null = null;

/** The ticker in the running server (never in tests): shortly after the start, then every five minutes. */
export function initCoreKostenAbholung(): void {
  if (ticker) return;
  const lauf = () =>
    void alsBetrieb('ki-kosten-core', () => holeCoreKosten()).catch((err: unknown) =>
      logger.warn({ err }, 'ki-kosten: Durchgang gescheitert')
    );
  start = setTimeout(lauf, 30_000);
  start.unref?.();
  ticker = setInterval(lauf, ABHOL_INTERVALL_MS);
  ticker.unref?.();
}

export function stopCoreKostenAbholung(): void {
  if (start) clearTimeout(start);
  if (ticker) clearInterval(ticker);
  start = null;
  ticker = null;
}
