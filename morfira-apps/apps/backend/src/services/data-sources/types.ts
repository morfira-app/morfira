import type { ContextTree, ElementDebug } from '@morfira/types';

/**
 * Resolve transparency captured per data source (Phase 13) when `collectDebug` is set.
 *
 * **Derived from the shared type, not maintained beside it.** Both descriptions drifted
 * apart: `truncated` (ADR 0078) was only here and traveled by spread into a response whose
 * type did not know the field — a reader could not see it (B5). Now the element part
 * (`elementId`/`elementType`), which only the caller knows, is the **only** difference.
 */
export type DataSourceDebug = Omit<ElementDebug, 'elementId' | 'elementType'>;

export interface DataSourceRunResult {
  rows: unknown[] | null;
  /**
   * The source truncated at its **default** limit — there are more rows (ADR 0078/0307).
   * The number is the limit. Unlike `debug.truncated`, this reaches the user even without the debug path;
   * an explicitly set `limit` does not report it, because "the newest 50" is intended.
   */
  truncatedAt?: number;
  /**
   * Not queried: a value is still missing (address token, required parameter of an operation) —
   * nothing went out. Unlike "empty": the remote system was not asked at all.
   */
  wartet?: true;
  /** Present only when `collectDebug` is true. */
  debug?: DataSourceDebug;
}

/** Shared per-run options every data-source handler receives (ADR 0044). */
export interface DataSourceRunOptions {
  context: ContextTree;
  isAdmin: boolean;
  /** Capture resolved text/values/duration (errors returned instead of thrown). */
  collectDebug: boolean;
  /** Assert read-only SQL before running (RBAC-gated ad-hoc queries). */
  enforceReadOnly: boolean;
  /**
   * Bypass the cache (ADR 0143). An intent of its **own** — before, it hung on
   * `collectDebug` and thereby also hit inspection mode, which does not want exactly that.
   */
  bypassCache: boolean;
  /**
   * Only rows that reach into this period (calendar with `loadVisibleRange`, ADR 0307). Set
   * by the page load and by `/resolve`, never from the stored source — the columns come from
   * the element configuration, the bounds from the period the calendar reports.
   */
  visibleRange?: VisibleRangeFilter;
  /** Only the first page (table with server paging, ADR 0443) — an operation then does not page. */
  nurErsteSeite?: boolean;
}

/** Start ≤ `to` and (end, otherwise start) ≥ `from` — calendar days, both ends included. */
export interface VisibleRangeFilter {
  start: string;
  end: string | null;
  from: string;
  to: string;
}

/**
 * One data-source type = one registered handler (ADR 0044). Contract: return `{ rows: null }`
 * for a non-runnable config; without `collectDebug` errors propagate, with it they are captured
 * into `debug.error` — exactly the behaviour the former if-chain in data-source.ts implemented.
 */
export type DataSourceHandler = (
  dataSource: Record<string, unknown>,
  opts: DataSourceRunOptions
) => Promise<DataSourceRunResult>;
