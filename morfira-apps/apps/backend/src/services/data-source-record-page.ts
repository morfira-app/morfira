import type { ContextTree } from '@morfira/types';
import { markiereKiHerkunft } from './records/ki-herkunft.js';
import { resolveRecordSource, type ResolvedRecordSource } from './data-sources/sources/record.js';
import {
  queryRecordDistinctValues,
  queryRecordDistinctValuesAus,
  queryRecordGroups,
  queryRecordGroupsAus,
  queryRecordPage,
  queryRecordPageAus,
  type RecordGroup,
  type RecordGroupBy,
  type RecordPageOptions,
} from './records/record-page.js';
import { quelleMitLabels } from './records/record-pfade.js';
import { resolveLookups } from './records/record-store.js';
import { applyReferenceLabels } from './records/reference-lookups.js';

/**
 * Server-side paging for `record` sources (ADR 0078) — the third counterpart next to
 * `data-source-page.ts` (local SQL) and `data-source-api-page.ts` (REST).
 *
 * The structure is deliberately the same as in the read path: first resolve the source (tokens in the
 * declarative filters), then fetch a page, then apply lookups and reference labels. Whoever switches
 * the element to server operation should see the same data — only page by page.
 */

/**
 * The source with the reference labels the request names (ADR 0601) — `null` if it names none. A
 * label (`<field>_label`) exists only after the query; filtering, sorting, grouping or counting over it
 * needs it in SQL, otherwise the request silently finds nothing.
 */
async function labelQuelle(
  appId: number,
  resolved: ResolvedRecordSource,
  felder: Array<string | undefined>
): Promise<string | null> {
  if (resolved.labels.length === 0) return null;
  const genannt = new Set<string>([
    ...felder.filter((f): f is string => typeof f === 'string'),
    // The source's own filters may name a label, too.
    ...Object.keys(resolved.filters),
    ...resolved.where.map((w) => w.field),
  ]);
  const noetig = resolved.labels.filter((l) => genannt.has(l.to));
  return noetig.length > 0 ? quelleMitLabels(appId, resolved.collection, noetig) : null;
}

/** The fields a page request names: header filters, operator filters, sort and metrics. */
function genannteFelder(opts: Partial<RecordPageOptions>): Array<string | undefined> {
  return [
    ...(opts.filters ?? []).map((f) => f.field),
    ...(opts.where ?? []).map((w) => w.field),
    opts.sort?.field,
    ...(opts.aggregates ?? []).filter((a) => !a.formel).map((a) => a.field),
  ];
}

export async function runPagedRecordQuery(
  dataSource: Record<string, unknown> | null,
  context: ContextTree,
  isAdmin: boolean,
  appId: number,
  opts: Omit<RecordPageOptions, 'baseFilters' | 'baseWhere'>
): Promise<{ rows: unknown[]; total: number; aggregates?: Record<string, number | null> } | null> {
  const resolved = await resolveRecordSource(dataSource, context, isAdmin);
  if (!resolved) return null;

  const mitBasis = { ...opts, baseFilters: resolved.filters, baseWhere: resolved.where };
  const quelle = await labelQuelle(appId, resolved, genannteFelder(opts));
  const page = quelle
    ? await queryRecordPageAus(quelle, mitBasis)
    : await queryRecordPage(appId, resolved.collection, mitBasis);

  // Lookups run over the **page**, not over the whole stock — look up 25 rows instead of
  // 100,000. That is exactly what paging is for.
  if (resolved.lookups.length > 0) await resolveLookups(appId, page.rows, resolved.lookups);
  applyReferenceLabels(page.rows, resolved.labels);
  // The mark "last written by an AI" (ADR 0618) — like the lookups over the page, one query.
  await markiereKiHerkunft(appId, resolved.collection, page.rows);

  return page;
}

/**
 * Groups of a `record` source (ADR 0429) — with the source's filters, like page and footer. `null`
 * if the source cannot be resolved or the field cannot be grouped.
 */
export async function runRecordGroups(
  dataSource: Record<string, unknown> | null,
  context: ContextTree,
  isAdmin: boolean,
  appId: number,
  opts: Omit<RecordPageOptions, 'baseFilters' | 'baseWhere'>,
  group: RecordGroupBy
): Promise<{ groups: RecordGroup[]; groupCount: number } | null> {
  const resolved = await resolveRecordSource(dataSource, context, isAdmin);
  if (!resolved) return null;
  const mitBasis = { ...opts, baseFilters: resolved.filters, baseWhere: resolved.where };
  const quelle = await labelQuelle(appId, resolved, [...genannteFelder(opts), group.field]);
  return quelle
    ? queryRecordGroupsAus(quelle, mitBasis, group)
    : queryRecordGroups(appId, resolved.collection, mitBasis, group);
}

/** Choice values of the select filters of a server-side loaded `record` table. */
export async function runRecordDistinctValues(
  dataSource: Record<string, unknown> | null,
  context: ContextTree,
  isAdmin: boolean,
  appId: number,
  opts: {
    fields: string[];
    allowedFields: string[];
    limit: number;
    /** Set header filters — only for dependent filters (ADR 0260). */
    filters?: RecordPageOptions['filters'];
  }
): Promise<Record<string, string[]> | null> {
  const resolved = await resolveRecordSource(dataSource, context, isAdmin);
  if (!resolved) return null;
  const werteOpts = {
    allowedFields: opts.allowedFields,
    fields: opts.fields,
    valueLimit: opts.limit,
    // The source's filters apply here too: the offered values must not reveal more
    // than the table would show.
    baseFilters: resolved.filters,
    baseWhere: resolved.where,
    ...(opts.filters ? { filters: opts.filters } : {}),
    limit: 0,
    offset: 0,
  };
  const quelle = await labelQuelle(appId, resolved, [
    ...opts.fields,
    ...(opts.filters ?? []).map((f) => f.field),
  ]);
  return quelle
    ? queryRecordDistinctValuesAus(quelle, werteOpts)
    : queryRecordDistinctValues(appId, resolved.collection, werteOpts);
}
