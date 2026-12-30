import { useEffect, useRef } from 'react';
import { useQuery, useQueryClient } from '@tanstack/react-query';
import { api, ApiClientError } from '../../../lib/api-client.js';
import {
  collectDataSourceParams,
  collectDataSourceRefs,
  collectTokenRefsDeep,
} from '../../page-viewer/collect-token-refs.js';
import type { AggregateKind } from './aggregates.js';
import type { ServerTableState } from './DataTable.js';

/**
 * Fetches one server-side page slice for a `table` element in server mode (T6). Translates the
 * DataTable's sorting/column-filter state into the backend contract `{ sort, filters }` and posts
 * to `…/elements/:id/page`, which wraps the element's local SQL into a LIMIT/OFFSET slice + count.
 * `keepPreviousData` keeps the prior page visible while the next loads (no flicker).
 *
 * The values of the other page elements travel along: without them a server-paginated table
 * **cannot** depend on a filter element — the server resolves `${page.elements.X.value}` to
 * nothing and returns the unfiltered set. The endpoint has long accepted them (`body.elements`),
 * but nobody sent them; the filters of the run list went nowhere that way. They also belong in the
 * `queryKey`, otherwise the old response stays.
 */
/** A footer aggregate that the server is to compute over the filtered total set. */
export interface ServerAggregateSpec {
  field: string;
  kind: AggregateKind;
}

export interface ServerRowsResult {
  rows: Record<string, unknown>[];
  total: number;
  /** Results per `<field>:<kind>` — over **all** filtered rows, not just the page. */
  aggregates: Record<string, number | null>;
  isLoading: boolean;
  isError: boolean;
  /**
   * The values the query depends on (elements of the source, parameters), as text — if it
   * changes, the key fetches the page anew anyway (`useSeitenNachNachladen`).
   */
  bezug: string;
  /** When the page shown last came from the server (ms) — 0 as long as none has arrived. */
  geholtAm: number;
}

/**
 * “Nothing loaded yet” is always the **same** value (ADR 0639). The table publishes its rows as soon
 * as they change; a new empty array per render counted as a change, the table heard its own
 * registration and rendered again — in an endless loop if the query failed.
 */
const NO_ROWS: Record<string, unknown>[] = [];
const NO_AGGREGATES: Record<string, number | null> = {};

export function useServerRows(opts: {
  appId: number;
  pageId: number;
  elementId: number;
  state: ServerTableState;
  context: {
    params?: Record<string, string>;
    flow?: Record<string, string>;
    elements?: Record<string, unknown>;
  };
  /** Footer aggregates of the configured columns; empty ⇒ the server computes none. */
  aggregates: ServerAggregateSpec[];
  enabled: boolean;
  /**
   * The elements the source depends on (`quellenElemente`, without the table itself) — only
   * their values travel along and are part of the key (see `abhaengigeElementWerte`).
   */
  refs: QuellenElemente;
}): ServerRowsResult {
  const { appId, pageId, elementId, state, context, aggregates, enabled } = opts;
  const elements = abhaengigeElementWerte(context.elements, opts.refs);

  const first = state.sorting[0];
  const sort = first ? { field: first.id, dir: first.desc ? 'desc' : 'asc' } : undefined;
  const filters = toServerFilters(state.columnFilters);

  const query = useQuery({
    queryKey: [
      'table-server-page',
      appId,
      pageId,
      elementId,
      state.pageIndex,
      state.pageSize,
      sort,
      filters,
      context.params,
      context.flow,
      elements,
      aggregates,
    ],
    queryFn: () =>
      api.post<{
        data: {
          rows: Record<string, unknown>[];
          total: number;
          aggregates?: Record<string, number | null>;
        };
      }>(`/api/apps/${appId}/pages/${pageId}/elements/${elementId}/page`, {
        pageIndex: state.pageIndex,
        pageSize: state.pageSize,
        ...(sort ? { sort } : {}),
        filters,
        aggregates,
        params: context.params ?? {},
        elements,
        flow: context.flow ?? {},
      }),
    enabled,
    placeholderData: (prev) => prev,
    // A rejection (4xx — say, a source whose value is still missing) comes out the same the second
    // time; only an outage (5xx, network) is retried once. Before, every rejection came twice.
    retry: (versuche, fehler) =>
      versuche < 1 && !(fehler instanceof ApiClientError && fehler.status < 500),
  });

  return {
    rows: query.data?.data.rows ?? NO_ROWS,
    total: query.data?.data.total ?? 0,
    aggregates: query.data?.data.aggregates ?? NO_AGGREGATES,
    isLoading: query.isFetching,
    isError: query.isError,
    bezug: JSON.stringify([elements, context.params ?? {}]),
    geholtAm: query.dataUpdatedAt,
  };
}

/**
 * After the table has been reloaded (action with `reloadRefs`, row action, `reload` event), every
 * remembered page is stale: the current one fetches itself anew, the others on the next page turn.
 * Before, a server table kept showing the old rows after "Löschen" (delete), and a page already
 * seen came out of the cache for 30 s (`staleTime`).
 *
 * If the page reloaded the table **because** a value it depends on changed (filter element,
 * selection of another table), the new key has already fetched the page — then it stays at that
 * one request. The decision is made on the `bezug`, not on time: an input field reloads its
 * dependents only after a debounce, and the page of the new key is already there by then.
 */
export function useSeitenNachNachladen(opts: {
  enabled: boolean;
  /** The page is reloading this element right now (`reloadingIds`). */
  imNachladen: boolean;
  /** `bezug`, `holt` (`isLoading`) and `geholtAm` from `useServerRows`. */
  bezug: string;
  holt: boolean;
  geholtAm: number;
  queryKey: readonly unknown[];
}): void {
  const { enabled, imNachladen, bezug, holt, geholtAm, queryKey } = opts;
  const qc = useQueryClient();
  const lief = useRef(false);
  const seit = useRef(0);
  const bezugZuletzt = useRef(bezug);
  const schluessel = JSON.stringify(queryKey);
  useEffect(() => {
    if (!enabled) return;
    if (imNachladen) {
      if (!lief.current) seit.current = Date.now();
      lief.current = true;
      return;
    }
    if (!lief.current) return;
    lief.current = false;
    const wertWechsel = bezugZuletzt.current !== bezug;
    bezugZuletzt.current = bezug;
    // A new value is a new key: its only remembered page is the one just fetched. Likewise if the
    // page arrived during the reload anyway (reload in the chain, ADR 0138).
    if (wertWechsel || holt || geholtAm >= seit.current) return;
    void qc.invalidateQueries(
      { queryKey: JSON.parse(schluessel) as unknown[] },
      { cancelRefetch: false }
    );
  }, [enabled, imNachladen, bezug, holt, geholtAm, schluessel, qc]);
}

/**
 * The elements a source depends on — per ref name, whether the element's **rows** belong to it
 * (`true`). An admin's source carries the paths (`${page.elements.t.value.id}` — only the value),
 * the client view of a non-admin only the empty shell `${page.elements.t}` (ADR 0175): then it is
 * not visible which field is meant, and the rows are included to be safe.
 */
export type QuellenElemente = Readonly<Record<string, boolean>>;

export function quellenElemente(
  dataSource: unknown,
  ownRef: string | null | undefined
): QuellenElemente {
  const out: Record<string, boolean> = {};
  for (const ref of collectTokenRefsDeep(dataSource)) {
    const teile = ref.split('.');
    if (teile[0] !== 'page' || teile[1] !== 'elements') continue;
    const name = teile[2];
    if (!name || name === ownRef) continue;
    const feld = teile[3];
    out[name] = (out[name] ?? false) || feld === undefined || feld === 'rows';
  }
  return out;
}

/**
 * The values of the elements the source depends on — and only those.
 *
 * The table publishes its loaded rows as a value of its own (`rows`, for dependent elements). If
 * all values of the page traveled along, the query key depended on responses: on its own value
 * (three calls of the first page after the page load, existing-data finding B5) and on the rows of
 * **every other** table — two server tables reloaded each other, and paging in one fetched the
 * other too (review of B5). The server resolves only `${page.elements.X…}` in the source; the
 * rows of an element travel along only where the source names them or where it is not visible
 * which field it means (`quellenElemente`).
 */
export function abhaengigeElementWerte(
  elements: Record<string, unknown> | undefined,
  refs: QuellenElemente
): Record<string, unknown> {
  const out: Record<string, unknown> = {};
  if (!elements) return out;
  for (const ref of Object.keys(refs).sort()) {
    if (!Object.hasOwn(elements, ref)) continue;
    const eintrag = elements[ref];
    if (refs[ref] || !eintrag || typeof eintrag !== 'object') {
      out[ref] = eintrag;
      continue;
    }
    const ohne = { ...(eintrag as Record<string, unknown>) };
    delete ohne['rows'];
    out[ref] = ohne;
  }
  return out;
}

/**
 * The values the table's source hangs on (`${page.elements.X…}`, `${params.Y}`) — as comparison
 * text. If it changes, it is a different data set, and the table starts at page 1: a filter
 * element would otherwise switch to page 3 and show page 3 of the new, perhaps shorter section
 * (existing-data finding B5). Other elements of the page do not reset. The rows of a referenced
 * table do not count (they change with every page turn), only value and selection.
 */
export function quellenBezug(
  dataSource: unknown,
  tree: { page: { elements: Record<string, unknown> }; params: Record<string, string> },
  ownRef: string | null | undefined
): string {
  const refs = collectDataSourceRefs(dataSource)
    .filter((r) => r !== ownRef)
    .sort();
  const params = collectDataSourceParams(dataSource).sort();
  const ohneZeilen = (eintrag: unknown): unknown => {
    if (!eintrag || typeof eintrag !== 'object') return eintrag ?? null;
    const kopie = { ...(eintrag as Record<string, unknown>) };
    delete kopie['rows'];
    return kopie;
  };
  return JSON.stringify([
    refs.map((r) => ohneZeilen(tree.page.elements[r])),
    params.map((p) => tree.params[p] ?? null),
  ]);
}

/**
 * The column filters in the form of the server contract `{ field, value }`. The server filters
 * only over strings (substring); range and multi-select filters carry other values and drop out.
 * Shared with the value pool of the dependent filters (ADR 0260) — both must mean the same
 * filters, otherwise the choice would offer values that the page does not show at all.
 */
export function toServerFilters(
  columnFilters: ServerTableState['columnFilters']
): { field: string; value: string }[] {
  return columnFilters
    .filter(
      (f): f is { id: string; value: string } => typeof f.value === 'string' && f.value !== ''
    )
    .map((f) => ({ field: f.id, value: f.value }));
}
