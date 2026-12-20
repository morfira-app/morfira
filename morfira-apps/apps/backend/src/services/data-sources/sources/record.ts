import { resolveTokens } from '@morfira/token-resolver';
import type { RecordFilter, RecordLookup } from '@morfira/zod-schemas';
import type { ContextTree } from '@morfira/types';
import { pool } from '../../../db/pool.js';
import {
  loadCollectionSchema,
  queryRecords,
  RECORD_DEFAULT_LIMIT,
  resolveLookups,
} from '../../records/record-store.js';
import {
  applyReferenceLabels,
  deriveReferenceLookups,
  type ReferenceLabel,
} from '../../records/reference-lookups.js';
import { registerDataSourceType } from '../registry.js';

// `record` data source (app record store, migration 034): reads a collection as flat rows.
// Filter values are token templates and are resolved before the parameterized binding.
/**
 * The configuration of a `record` source with resolved tokens — the shared preamble of the read
 * path **and** server-side paging (ADR 0078).
 *
 * Kept separate because both paths **must** apply the same filters: the declarative
 * `filters`/`where` of a source are often a visibility boundary (`${user.TENANT}`). A second
 * path that rebuilds them instead of using them would sooner or later have applied them only almost the same.
 */
export interface ResolvedRecordSource {
  collection: string;
  filters: Record<string, string>;
  where: RecordFilter[];
  lookups: RecordLookup[];
  labels: ReferenceLabel[];
}

export async function resolveRecordSource(
  dataSource: Record<string, unknown> | null,
  context: ContextTree,
  isAdmin: boolean
): Promise<ResolvedRecordSource | null> {
  const collection = dataSource?.['collection'];
  if (typeof collection !== 'string' || collection.length === 0) return null;

  const rawFilters = (dataSource?.['filters'] ?? {}) as Record<string, string>;
  const filters: Record<string, string> = {};
  for (const [field, template] of Object.entries(rawFilters)) {
    filters[field] = resolveTokens(template, context, isAdmin);
  }
  // Operator `where`: string values (also in arrays) are token templates → resolve before binding.
  const where = ((dataSource?.['where'] ?? []) as RecordFilter[]).map((f) => ({
    ...f,
    value: resolveFilterValue(f.value, context, isAdmin),
  }));
  const lookups = [...((dataSource?.['lookups'] ?? []) as RecordLookup[])];
  // `resolveReferences` (opt-in): also resolve the collection schema's relations, instead of
  // declaring them a second time by hand here. Not automatic — every lookup is an
  // additional query, and whoever only needs the foreign keys should not pay for them.
  let labels: ReferenceLabel[] = [];
  if (dataSource?.['resolveReferences'] === true) {
    const schema = await loadCollectionSchema(pool, context.app.APP_ID, collection);
    if (schema) {
      const derived = deriveReferenceLookups(schema.fields, lookups);
      lookups.push(...derived.lookups);
      labels = derived.labels;
    }
  }
  return { collection, filters, where, lookups, labels };
}

registerDataSourceType(
  'record',
  async (dataSource, { context, isAdmin, collectDebug, visibleRange }) => {
    const started = Date.now();
    const resolved = await resolveRecordSource(dataSource, context, isAdmin);
    if (!resolved) return { rows: null };
    const { collection, filters, where, lookups, labels } = resolved;
    const opts: Parameters<typeof queryRecords>[2] = { filters, where };
    if (typeof dataSource['orderBy'] === 'string') opts.orderBy = dataSource['orderBy'];
    if (dataSource['orderDir'] === 'asc' || dataSource['orderDir'] === 'desc') {
      opts.orderDir = dataSource['orderDir'];
    }
    if (typeof dataSource['limit'] === 'number') opts.limit = dataSource['limit'];
    if (typeof dataSource['offset'] === 'number') opts.offset = dataSource['offset'];
    if (visibleRange) opts.range = visibleRange;
    const ausdruecklich = typeof dataSource['limit'] === 'number';
    // Request one row more than is to be delivered: if it comes back, the result is
    // capped. That costs nothing — unlike a second COUNT over the whole stock — and
    // answers the only question a truncated list leaves open: is there more?
    const wanted = opts.limit ?? RECORD_DEFAULT_LIMIT;
    opts.limit = wanted + 1;

    try {
      const fetched = await queryRecords(context.app.APP_ID, collection, opts);
      const truncated = fetched.length > wanted;
      const rows = truncated ? fetched.slice(0, wanted) : fetched;
      if (lookups.length > 0) await resolveLookups(context.app.APP_ID, rows, lookups);
      applyReferenceLabels(rows, labels);
      if (truncated) {
        // Visible even without debug mode: a list that silently withholds half
        // is a data error and not a matter of form. Since ADR 0307 it also reaches the interface
        // (`truncatedAt`); it stays in the operations log as well.
        console.warn(
          `record:${collection} (App ${context.app.APP_ID}): Ergebnis bei ${wanted} Zeilen gekappt — ` +
            `es gibt mehr. Serverseitiges Paging am Element einschalten (ADR 0078).`
        );
      }
      // Only the default limit reaches the user: an explicitly set `limit` is intentional (ADR 0307).
      const meldung = truncated && !ausdruecklich ? { truncatedAt: wanted } : {};
      if (!collectDebug) return { rows, ...meldung };
      return {
        rows,
        ...meldung,
        debug: {
          text: visibleRange
            ? `record:${collection} · Zeitraum ${visibleRange.from} – ${visibleRange.to}`
            : `record:${collection}`,
          values: [...Object.values(filters), ...where.map((f) => f.value)],
          durationMs: Date.now() - started,
          rowCount: rows.length,
          ...(truncated ? { truncated: true } : {}),
        },
      };
    } catch (err) {
      if (!collectDebug) throw err;
      const message = err instanceof Error ? err.message : String(err);
      return {
        rows: null,
        debug: {
          text: `record:${collection}`,
          values: [],
          durationMs: Date.now() - started,
          error: message,
        },
      };
    }
  }
);

/** Resolves token templates in an operator filter value: string + string array elements. */
function resolveFilterValue(value: unknown, context: ContextTree, isAdmin: boolean): unknown {
  if (typeof value === 'string') return resolveTokens(value, context, isAdmin);
  if (Array.isArray(value)) {
    return value.map((v) => (typeof v === 'string' ? resolveTokens(v, context, isAdmin) : v));
  }
  return value;
}
