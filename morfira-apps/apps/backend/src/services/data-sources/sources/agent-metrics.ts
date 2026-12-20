import { AGENT_METRICS_VIEWS, type AgentMetricsView } from '@morfira/zod-schemas';

import { agentenZeilen, holeKennzahlen, kennzahlenZeilen } from '../../ai/agenten-kennzahlen.js';
import { agentenUmfang } from '../../ai/agenten-sicht.js';
import { registerDataSourceType } from '../registry.js';
import type { DataSourceRunResult } from '../types.js';
import { agentenQuelle, mitAppSlug, ohneCore } from './agent-runs.js';

/**
 * `agent-metrics`: the figures of the Core agents as rows (Apps ADR 0593).
 *
 * `metricsView` decides what a row is: `agents` (one per agent — runs, rates, cost, approvals,
 * budget, last and next run), `totals` (one row for KPIs), `timeline` (one per day for a chart),
 * `tools` (one per agent and tool). Figures are **per agent, never per person** (E5): Core groups
 * nothing by who started a run, and this source adds no such column.
 *
 * Who sees the figures of which agent is decided by `agentenUmfang` at every call. A person who
 * sees none gets no row — also no row of zeros, which would say "nothing ran".
 */
registerDataSourceType('agent-metrics', async (dataSource, opts): Promise<DataSourceRunResult> => {
  const { context, isAdmin, collectDebug } = opts;
  const start = Date.now();
  const person = { username: String(context.user.USERNAME ?? ''), isAdmin };
  const wahl = await mitAppSlug(agentenQuelle(dataSource, opts), context.app.APP_ID);
  const gewaehlt = dataSource['metricsView'];
  const view: AgentMetricsView = AGENT_METRICS_VIEWS.includes(gewaehlt as AgentMetricsView)
    ? (gewaehlt as AgentMetricsView)
    : 'agents';
  const text = `agent-metrics ${view} ${wahl.alle ? 'all' : `app=${wahl.appSlug ?? '—'}`}${
    wahl.agent ? ` agent=${wahl.agent}` : ''
  } days=${wahl.days}`;
  const fertig = (rows: unknown[]) =>
    collectDebug
      ? {
          rows,
          debug: { text, values: [], durationMs: Date.now() - start, rowCount: rows.length },
        }
      : { rows };

  if (!person.username || (!wahl.alle && !wahl.appSlug)) return fertig([]);
  try {
    // One row per agent carries, besides the figures, what is waiting right now.
    if (view === 'agents') return fertig((await agentenZeilen(person, wahl, wahl.days)) ?? []);
    const { kennzahlen } = await agentenUmfang(person, wahl);
    if (!kennzahlen) return fertig([]);
    kennzahlen.set('since', new Date(Date.now() - wahl.days * 86_400_000).toISOString());
    return fertig(kennzahlenZeilen(await holeKennzahlen(kennzahlen, person), view));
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
