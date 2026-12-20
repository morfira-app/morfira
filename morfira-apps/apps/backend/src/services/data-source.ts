import { getDataSourceHandler, unknownTypeMessage } from './data-sources/registry.js';
import { AppError } from '../middleware/error-handler.js';
import type { DataSourceRunResult, VisibleRangeFilter } from './data-sources/types.js';
import './data-sources/sources/record.js'; // registers the record-store source (side effect)
import './data-sources/sources/static.js'; // registers the inline static source
import './data-sources/sources/api.js'; // registers the REST source (SSRF-guarded, N1 connectors)
import './data-sources/sources/sql.js'; // registers the sql source (+ `external` alias)
import './data-sources/sources/sse.js'; // registers the sse source (B6: live-pushed, proxy + client reader)
import './data-sources/sources/workflow-task.js'; // registers the task source (Workflow-Aufgaben, ADR 0415)
import './data-sources/sources/agent-runs.js'; // registers the runs of the Core agents (ADR 0593)
import './data-sources/sources/agent-metrics.js'; // registers the figures of the Core agents (ADR 0593)
import type { ContextTree } from '@morfira/types';

export type {
  DataSourceDebug,
  DataSourceRunResult,
  VisibleRangeFilter,
} from './data-sources/types.js';

/**
 * Executes a single element's `data_source` and returns its rows (or `{ rows: null }` if it is
 * not a runnable source). Centralizes the shared entry point so the page-load and `/resolve`
 * paths use one implementation; the per-type logic lives in the data-source registry
 * (`services/data-sources/`, ADR 0044) — this facade dispatches only, exactly like the
 * action-/workflow-engine cores.
 *
 * With `collectDebug`, handlers return resolved text/values/duration (and capture errors instead
 * of throwing) for the admin transparency view.
 *
 * **`enforceReadOnly` is the default** (audit S-16). Data sources *read* — that is the whole
 * purpose (ADR 0008). Still, the default was `false`, and the most common path of all,
 * the page load, did not pass the parameter: element SQL ran there on the **write-capable**
 * pool, without a `READ ONLY` transaction — a data-modifying CTE (which passes the first-word
 * check) would have gone through. Whoever really wants to write now has to say so explicitly.
 */
export async function runDataSourceQuery(
  dataSource: Record<string, unknown> | null,
  context: ContextTree,
  isAdmin: boolean,
  collectDebug = false,
  enforceReadOnly = true,
  /**
   * Bypass the cache and really ask the remote system (ADR 0143).
   *
   * Until then the **debug path** did that — whoever switched on inspection mode bypassed the
   * cache without meaning to (ADR 0116). So the mode showed something the user
   * never saw. Now it is an intent of its own: the test run (ADR 0115) and the "frisch
   * abrufen" (fetch fresh) button use it, inspection mode does not.
   */
  bypassCache = false,
  /** Read only a calendar's visible range (ADR 0307) — see `visible-range.ts`. */
  visibleRange?: VisibleRangeFilter,
  /**
   * The table pages on the server (ADR 0078): the page load only needs the first page — an
   * operation with its own paging then does not fetch all pages (ADR 0443, acceptance A-M2).
   */
  nurErsteSeite = false
): Promise<DataSourceRunResult> {
  if (!dataSource) return { rows: null };
  const handler = getDataSourceHandler(dataSource['type']);
  if (!handler) {
    // A **set but unknown** type is something different from a missing one: someone
    // (or an agent) made something up, and the element would otherwise stay silently empty without anyone
    // seeing why (finding B7 — the gap ADR 0112 left open here). What is valid is known by the
    // registry; the core only asks.
    const beanstandung = unknownTypeMessage(dataSource['type']);
    if (!beanstandung) return { rows: null };
    const fehler = new AppError(400, 'VALIDATION_ERROR', beanstandung);
    if (!collectDebug) throw fehler;
    return { rows: null, debug: { text: '', values: [], durationMs: 0, error: beanstandung } };
  }
  return handler(dataSource, {
    context,
    isAdmin,
    collectDebug,
    enforceReadOnly,
    bypassCache,
    ...(visibleRange ? { visibleRange } : {}),
    ...(nurErsteSeite ? { nurErsteSeite: true } : {}),
  });
}
