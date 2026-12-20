import type { ContextTree } from '@morfira/types';
import type { McpClient } from '../mcp/client.js';
import { resolveOptInApp, type McpResult } from '../mcp/opt-in.js';
import { sichtDerPerson } from '../mcp/person.js';
import { queryRecordsTool } from '../mcp/read-tools.js';
import { queryViewTool } from '../mcp/view-tools.js';
import {
  listReleasedViews,
  loadReleasedView,
  type ViewFieldInfo,
} from './assistant/view-registry.js';
import { queryView, type QueryViewArgs } from './assistant/query-view.js';
import { istRelativesDatum, loeseRelativesDatum } from './records/relative-daten.js';
import { onBehalfOf } from './heute/routinen.js';
import type { Seitensicht } from './seitenrecht/sichtbar.js';
import { rowsFingerprint, SPUR_WERKZEUGE, type Evidence } from './heute/lauf-spur.js';

/**
 * **Reading the evidence of an answer again** (ADR 0600).
 *
 * The thread keeps only what a reading asked and returned (arguments, hit count, fingerprint,
 * day — `Evidence`). When the person opens the evidence, the reading runs again: on behalf of the
 * person, through the same tool as their assistant, with **today's** permissions (E1) and against
 * the **day of the answer** for relative date values (L3). What comes back is the data as the page
 * would show it (E4) plus what was asked (L7) and whether something has changed since the answer.
 */

/** A column of the evidence table — title and display as on the page, where there is one (E4). */
export interface EvidenceColumn {
  field: string;
  title: string;
  /** Field type from the data model (`number`, `date`, …), if maintained. */
  type?: string;
  unit?: string;
  align?: 'left' | 'right' | 'center';
  /** The table's cell formatter (`money`, `date`, …), only for a view that is a table. */
  formatter?: { type: string; params?: Record<string, unknown> };
}

/** One condition of the reading, readable for the person (L7). */
export interface EvidenceFilter {
  field: string;
  title: string;
  op: string;
  /** Relative date values are shown resolved against the day of the answer. */
  value?: unknown;
  values?: unknown[];
}

export interface EvidenceReading {
  ok: true;
  tool: Evidence['tool'];
  app: string;
  /** View key or table name. */
  target: string;
  /** What to call it: the page title of a view, otherwise the target. */
  title: string;
  /** Where the data lives in the app — only views have a page. */
  link: { appSlug: string; pageSlug: string } | null;
  columns: EvidenceColumn[];
  rows: Array<Record<string, unknown>>;
  total: number;
  truncated: boolean;
  aggregates: Record<string, unknown> | null;
  groups: unknown;
  filters: EvidenceFilter[];
  sort: { field: string; title: string; dir: 'asc' | 'desc' } | null;
  day: string;
  /** Hit count at the time of the answer (`null`: trace from before ADR 0600). */
  totalThen: number | null;
  /** Hit count or rows differ from the time of the answer. */
  changed: boolean;
}

/**
 * Why evidence cannot be shown: no access on behalf set up, or the reading fails today (view no
 * longer released, permission withdrawn, page removed). `detail` is the tool's own sentence.
 */
export interface EvidenceUnavailable {
  ok: false;
  reason: 'no-access' | 'not-readable';
  detail?: string;
}

/** Is this a piece of evidence as `evidenceFrom` writes it? The thread is JSONB (pure). */
export function isEvidence(v: unknown): v is Evidence {
  if (!v || typeof v !== 'object') return false;
  const e = v as Record<string, unknown>;
  return (
    SPUR_WERKZEUGE.includes(e['tool'] as Evidence['tool']) &&
    !!e['args'] &&
    typeof e['args'] === 'object' &&
    !Array.isArray(e['args']) &&
    typeof e['day'] === 'string' &&
    /^\d{4}-\d{2}-\d{2}$/.test(e['day']) &&
    (e['total'] === null || typeof e['total'] === 'number') &&
    (e['fingerprint'] === null || typeof e['fingerprint'] === 'string')
  );
}

type ColumnConfig = {
  field?: unknown;
  title?: unknown;
  visible?: unknown;
  align?: unknown;
  formatter?: unknown;
};

/**
 * The columns of a view's evidence (E4, pure): the visible columns of the table on the page as far
 * as they are released, in their order, with title, alignment and formatter; otherwise the
 * released fields with their maintained labels. Without either, the keys of the rows.
 */
export function viewColumns(input: {
  fields: readonly string[];
  fieldInfo?: Record<string, ViewFieldInfo> | undefined;
  elementType: string;
  config: Record<string, unknown> | null;
  rowKeys: readonly string[];
}): EvidenceColumn[] {
  const released = new Set(input.fields.length > 0 ? input.fields : input.rowKeys);
  const info = (field: string): Pick<EvidenceColumn, 'type' | 'unit'> => {
    const i = input.fieldInfo?.[field];
    return { ...(i?.type ? { type: i.type } : {}), ...(i?.unit ? { unit: i.unit } : {}) };
  };
  const configured = input.config?.['columns'];
  if (input.elementType === 'table' && Array.isArray(configured)) {
    const columns: EvidenceColumn[] = [];
    for (const c of configured as ColumnConfig[]) {
      if (!c || typeof c.field !== 'string' || c.visible === false || !released.has(c.field)) {
        continue;
      }
      const f = c.formatter as { type?: unknown; params?: unknown } | undefined;
      columns.push({
        field: c.field,
        title: typeof c.title === 'string' && c.title ? c.title : c.field,
        ...info(c.field),
        ...(c.align === 'left' || c.align === 'right' || c.align === 'center'
          ? { align: c.align }
          : {}),
        ...(f && typeof f.type === 'string'
          ? {
              formatter: {
                type: f.type,
                ...(f.params && typeof f.params === 'object'
                  ? { params: f.params as Record<string, unknown> }
                  : {}),
              },
            }
          : {}),
      });
    }
    if (columns.length > 0) return columns;
  }
  return [...released].map((field) => ({
    field,
    title: input.fieldInfo?.[field]?.label || field,
    ...info(field),
  }));
}

/** The keys of the rows, without internal markers (`_freitext` …), in order of appearance (pure). */
export function rowKeys(rows: ReadonlyArray<Record<string, unknown>>): string[] {
  const keys = new Set<string>();
  for (const r of rows) for (const k of Object.keys(r)) if (!k.startsWith('_')) keys.add(k);
  return [...keys];
}

const resolve = (v: unknown, day: string): unknown =>
  istRelativesDatum(v) ? loeseRelativesDatum(v, day) : v;

/**
 * What was asked, readable (L7, pure): operator filters of a view (`filters`) or of a table
 * (`where`), equality filters of a table (`filters` as an object), and the sort — with the column
 * title and relative date values resolved against the day of the answer.
 */
export function describeQuery(
  evidence: Pick<Evidence, 'tool' | 'args' | 'day'>,
  columns: readonly EvidenceColumn[]
): { filters: EvidenceFilter[]; sort: EvidenceReading['sort'] } {
  const titleOf = (field: string): string => columns.find((c) => c.field === field)?.title ?? field;
  const a = evidence.args;
  const filters: EvidenceFilter[] = [];
  const operatorList = evidence.tool === 'apps_query_view' ? a['filters'] : a['where'];
  if (Array.isArray(operatorList)) {
    for (const f of operatorList as Array<Record<string, unknown>>) {
      if (!f || typeof f['field'] !== 'string') continue;
      filters.push({
        field: f['field'],
        title: titleOf(f['field']),
        op: typeof f['op'] === 'string' ? f['op'] : 'eq',
        ...(f['value'] !== undefined ? { value: resolve(f['value'], evidence.day) } : {}),
        ...(Array.isArray(f['values'])
          ? { values: (f['values'] as unknown[]).map((v) => resolve(v, evidence.day)) }
          : {}),
      });
    }
  }
  const equality = evidence.tool === 'apps_query_records' ? a['filters'] : undefined;
  if (equality && typeof equality === 'object' && !Array.isArray(equality)) {
    for (const [field, value] of Object.entries(equality as Record<string, unknown>)) {
      filters.push({ field, title: titleOf(field), op: 'eq', value: resolve(value, evidence.day) });
    }
  }
  const s = a['sort'] as { field?: unknown; dir?: unknown } | undefined;
  const sort =
    s && typeof s.field === 'string'
      ? {
          field: s.field,
          title: titleOf(s.field),
          dir: s.dir === 'desc' ? ('desc' as const) : ('asc' as const),
        }
      : null;
  return { filters, sort };
}

/**
 * Has the result changed since the answer? Hit count first, then the fingerprint — the latter only
 * for a complete reading: of a capped reading without a sort the database may pick other rows of
 * the same set, which would claim a change that is none (pure).
 */
export function changedSince(
  evidence: Pick<Evidence, 'total' | 'fingerprint'>,
  now: { total: number; rows: ReadonlyArray<unknown> }
): boolean {
  if (evidence.total !== null && evidence.total !== now.total) return true;
  if (now.rows.length < now.total) return false;
  return evidence.fingerprint !== null && evidence.fingerprint !== rowsFingerprint(now.rows);
}

const textOf = (r: McpResult): string =>
  r.content.map((c) => ('text' in c ? String(c.text) : '')).join('\n');

interface ToolData {
  rows?: Array<Record<string, unknown>>;
  total?: number;
  truncated?: boolean;
  aggregates?: Record<string, unknown>;
  groups?: unknown;
  page?: { slug?: string; title?: string };
}

/** The columns of a view as on its page — with the person's view of the pages (ADR 0331). */
async function columnsOfView(
  appId: number,
  key: string,
  sicht: Seitensicht,
  rows: ReadonlyArray<Record<string, unknown>>
): Promise<EvidenceColumn[] | null> {
  const [source, listed] = await Promise.all([
    loadReleasedView(appId, key, sicht),
    listReleasedViews(appId, sicht),
  ]);
  if (!source) return null;
  return viewColumns({
    fields: source.view.fields,
    fieldInfo: listed.find((v) => v.key === key)?.fieldInfo,
    elementType: source.view.elementType,
    config: source.config,
    rowKeys: rowKeys(rows),
  });
}

/** From the data a reading returned today, the evidence as the bar shows it (pure). */
export function assembleReading(
  evidence: Evidence,
  appSlug: string,
  data: ToolData,
  viewCols: EvidenceColumn[] | null
): EvidenceReading {
  const rows = data.rows ?? [];
  const total = typeof data.total === 'number' ? data.total : rows.length;
  const columns =
    viewCols ?? rowKeys(rows).map((field) => ({ field, title: field }) as EvidenceColumn);
  const target = String(evidence.args['view'] ?? evidence.args['collection'] ?? '');
  const pageSlug = evidence.tool === 'apps_query_view' ? data.page?.slug : undefined;
  return {
    ok: true,
    tool: evidence.tool,
    app: appSlug,
    target,
    title: data.page?.title || target,
    link: pageSlug ? { appSlug, pageSlug } : null,
    columns,
    rows,
    total,
    truncated: data.truncated === true,
    aggregates: data.aggregates ?? null,
    groups: data.groups ?? null,
    ...describeQuery(evidence, columns),
    day: evidence.day,
    totalThen: evidence.total,
    changed: changedSince(evidence, { total, rows }),
  };
}

/** Reads one piece of evidence of the personal assistant again, on behalf of `person`. */
export async function readEvidence(
  person: string,
  groups: string[],
  language: string,
  evidence: Evidence
): Promise<EvidenceReading | EvidenceUnavailable> {
  const appSlug = String(evidence.args['app'] ?? '');
  const result = await onBehalfOf(person, groups, language, async (client: McpClient) => {
    const opts = { today: evidence.day };
    const r =
      evidence.tool === 'apps_query_view'
        ? await queryViewTool(
            evidence.args as unknown as Parameters<typeof queryViewTool>[0],
            client,
            opts
          )
        : await queryRecordsTool(
            evidence.args as unknown as Parameters<typeof queryRecordsTool>[0],
            client,
            opts
          );
    if (r.isError) return { error: textOf(r).slice(0, 500) } as const;
    let data: ToolData;
    try {
      data = JSON.parse(textOf(r)) as ToolData;
    } catch {
      return { error: 'Unexpected answer of the tool' } as const;
    }
    let cols: EvidenceColumn[] | null = null;
    if (evidence.tool === 'apps_query_view') {
      const app = await resolveOptInApp(appSlug, client);
      if (app.ok) {
        cols = await columnsOfView(
          app.id,
          String(evidence.args['view'] ?? ''),
          await sichtDerPerson(app.id, person),
          data.rows ?? []
        );
      }
    }
    return { data, cols } as const;
  });
  if (result === null) return { ok: false, reason: 'no-access' };
  if ('error' in result) return { ok: false, reason: 'not-readable', detail: result.error };
  return assembleReading(evidence, appSlug, result.data, result.cols);
}

/**
 * Reads one piece of evidence of the **user assistant** of an app again (Phase 4): through the same
 * `queryView` as its question, with the context and page view of the asking person — a released
 * view depends only on `user`/`app`/`sys` and on declared parameters, which travel in the
 * arguments (ADR 0099), so a fresh context reads what the question read.
 */
export async function readViewEvidence(
  appId: number,
  appSlug: string,
  evidence: Evidence,
  context: ContextTree,
  sicht: Seitensicht
): Promise<EvidenceReading | EvidenceUnavailable> {
  try {
    const result = await queryView(
      appId,
      evidence.args as unknown as QueryViewArgs,
      context,
      sicht
    );
    const data: ToolData = result;
    const key = String(evidence.args['view'] ?? '');
    return assembleReading(
      evidence,
      appSlug,
      data,
      await columnsOfView(appId, key, sicht, result.rows)
    );
  } catch (err) {
    return {
      ok: false,
      reason: 'not-readable',
      detail: (err instanceof Error ? err.message : String(err)).slice(0, 500),
    };
  }
}
