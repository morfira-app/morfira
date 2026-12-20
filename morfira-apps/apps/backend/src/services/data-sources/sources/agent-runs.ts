import { resolveTokens } from '@morfira/token-resolver';
import { AGENT_SOURCE_MAX_DAYS } from '@morfira/zod-schemas';

import { pool } from '../../../db/pool.js';
import { AppError } from '../../../middleware/error-handler.js';
import { holeAktivitaet, kostenJeAnfrage, laufZeile } from '../../ai/agenten-kennzahlen.js';
import { agentenUmfang } from '../../ai/agenten-sicht.js';
import { registerDataSourceType } from '../registry.js';
import type { DataSourceRunOptions, DataSourceRunResult } from '../types.js';

/** Rows without an explicit `limit`. */
export const AGENT_RUNS_DEFAULT_LIMIT = 50;
/** Core delivers at most this many runs per call. */
export const AGENT_RUNS_MAX_LIMIT = 200;
export const AGENT_SOURCE_DEFAULT_DAYS = 30;

/**
 * A narrowing setting with its tokens resolved. A token that did **not** resolve (nothing selected
 * yet in the element it points to) counts as "not set": these settings only narrow within what the
 * person may see anyway, so "no selection" reads as "all of it" — a list beside a selection shows
 * everything until something is picked, instead of standing empty.
 */
export function eingrenzung(
  wert: unknown,
  { context, isAdmin }: Pick<DataSourceRunOptions, 'context' | 'isAdmin'>
): string {
  if (typeof wert !== 'string' || !wert.trim()) return '';
  const aufgeloest = resolveTokens(wert, context, isAdmin).trim();
  return aufgeloest.includes('${') ? '' : aufgeloest;
}

/** What both agent sources read from their configuration — tokens resolved, bounds applied. */
export function agentenQuelle(
  dataSource: Record<string, unknown>,
  opts: Pick<DataSourceRunOptions, 'context' | 'isAdmin'>
): { appSlug: string | null; agent: string | null; days: number; alle: boolean } {
  const { context } = opts;
  const alle = dataSource['agentScope'] === 'all';
  const tage = Number(dataSource['days']);
  const slug = typeof context.app.APP_SLUG === 'string' ? context.app.APP_SLUG : '';
  const agent = eingrenzung(dataSource['agent'], opts);
  return {
    appSlug: alle ? null : slug || null,
    agent: agent || null,
    days:
      Number.isFinite(tage) && tage > 0
        ? Math.min(Math.floor(tage), AGENT_SOURCE_MAX_DAYS)
        : AGENT_SOURCE_DEFAULT_DAYS,
    alle,
  };
}

/**
 * The slug of the page's app, if the context does not carry it (`APP_SLUG` is optional): the
 * agents of an app are bound to its slug, so `agentScope: 'app'` needs one.
 */
export async function mitAppSlug<T extends { appSlug: string | null; alle: boolean }>(
  wahl: T,
  appId: unknown
): Promise<T> {
  if (wahl.alle || wahl.appSlug) return wahl;
  const id = Number(appId);
  if (!Number.isSafeInteger(id) || id <= 0) return wahl;
  const { rows } = await pool.query<{ slug: string | null }>(
    'SELECT slug FROM app.application WHERE id = $1',
    [id]
  );
  return { ...wahl, appSlug: rows[0]?.slug || null };
}

/** Without Core there are no agents — the source is then empty, not broken (ADR 0510). */
export function ohneCore(err: unknown): boolean {
  return err instanceof AppError && err.code === 'CORE_NOT_CONNECTED';
}

/**
 * `agent-runs`: the runs of the Core agents as rows (Apps ADR 0593).
 *
 * Any element shows them — a table, a timeline, a KPI over the count. **Which runs** a person gets
 * is decided by `agentenUmfang` at every call: what she started, what she is responsible for, the
 * agents of an app she manages; an instance admin everything. The configuration only narrows:
 * `agentScope` (this app or all), `agent`, `days`, `runStatus`, `limit`/`offset`. Question and
 * answer stay empty for whoever may only see that a run happened (`siehtInhalt`).
 *
 * A page that does not belong to an app with a slug and is not set to `all` has no scope — it
 * returns no row rather than every run.
 */
registerDataSourceType('agent-runs', async (dataSource, opts): Promise<DataSourceRunResult> => {
  const { context, isAdmin, collectDebug } = opts;
  const start = Date.now();
  const person = { username: String(context.user.USERNAME ?? ''), isAdmin };
  const wahl = await mitAppSlug(agentenQuelle(dataSource, opts), context.app.APP_ID);
  const explicit = Number(dataSource['limit']);
  const limit =
    Number.isFinite(explicit) && explicit > 0
      ? Math.min(Math.floor(explicit), AGENT_RUNS_MAX_LIMIT)
      : AGENT_RUNS_DEFAULT_LIMIT;
  const offset = Math.max(0, Math.floor(Number(dataSource['offset']) || 0));
  const status = eingrenzung(dataSource['runStatus'], opts);
  const text = `agent-runs ${wahl.alle ? 'all' : `app=${wahl.appSlug ?? '—'}`}${
    wahl.agent ? ` agent=${wahl.agent}` : ''
  } days=${wahl.days}${status ? ` status=${status}` : ''} limit=${limit} offset=${offset}`;
  const fertig = (rows: unknown[], extra: Partial<DataSourceRunResult> = {}) =>
    collectDebug
      ? {
          rows,
          ...extra,
          debug: { text, values: [], durationMs: Date.now() - start, rowCount: rows.length },
        }
      : { rows, ...extra };

  if (!person.username || (!wahl.alle && !wahl.appSlug)) return fertig([]);
  try {
    const { aktivitaet } = await agentenUmfang(person, wahl);
    aktivitaet.set('since', new Date(Date.now() - wahl.days * 86_400_000).toISOString());
    aktivitaet.set('limit', String(limit));
    aktivitaet.set('offset', String(offset));
    if (status) aktivitaet.set('status', status);
    const antwort = await holeAktivitaet(aktivitaet, person);
    const kosten = await kostenJeAnfrage(
      antwort.items.map((l) => l.request_id ?? '').filter((id) => id)
    );
    const rows = antwort.items.map((l) => laufZeile(l, person, kosten));
    const mehr = antwort.total > offset + rows.length;
    return fertig(
      rows,
      mehr && !(Number.isFinite(explicit) && explicit > 0) ? { truncatedAt: limit } : {}
    );
  } catch (err) {
    if (ohneCore(err)) return fertig([]);
    if (!collectDebug) throw err;
    return {
      rows: [],
      debug: {
        text,
        values: [],
        durationMs: Date.now() - start,
        error: err instanceof Error ? err.message : String(err),
        errorKind: 'failed',
      },
    };
  }
});
