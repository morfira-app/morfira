import { formelAlsSql, type FormelTyp } from '@morfira/builder-shared';
import type { RecordFilter } from '@morfira/zod-schemas';
import { pool } from '../../db/pool.js';
import { buildRecordWhere } from './record-query.js';
import { recordSource, resolveCollectionTable } from './collection-table.js';
import type { RecordRow } from './record-store.js';
import type { ServerAggregate, ServerFilter, ServerSort } from '../data-source-page.js';
import { aggregateKey, isAggregateKind, zaehltZeilen } from '../data-source-page.js';

/**
 * Server-side paging for the `record` data source (ADR 0078).
 *
 * The paging route knew `api` and local SQL; a `record` source fell through and answered with
 * a 400. Exactly the data source in which taken-over Excel data lives thus had no
 * scalable read path — and the non-paged path cuts off at 1000 rows without saying so.
 *
 * **Two filter layers, and omitting the first would be a data leak:** the data source brings
 * its own, declaratively configured filters (`filters`/`where`, often with tokens like
 * `${user.TENANT}`). They apply **always**. The header filters of the table come additively on top
 * and are checked against the column whitelist. Field names and values remain throughout bound
 * `$n` parameters (coding rule 22) — with JSONB this works because `data->>$1` is a value access and
 * not an identifier.
 */

/*
 * Since ADR 0211 every query reads from the projection of the real collection table
 * (`recordSource`): the same shape `record_key, data, created_at, updated_at`, `data` as typed
 * JSON. The building blocks get the projection passed as `source` and thereby stay pure.
 */

export interface RecordPageOptions {
  /** Column fields of the element — whitelist for sorting and header filters. */
  allowedFields: string[];
  limit: number;
  offset: number;
  sort?: ServerSort;
  /** Header filters of the table (substring, as in the SQL path). */
  filters?: ServerFilter[];
  /**
   * Operator filters of the caller (`eq`, `ne`, `gte` …), against the same whitelist as the
   * header filters — the user assistant uses them to ask for periods and exclusions (ADR 0249).
   */
  where?: RecordFilter[];
  aggregates?: ServerAggregate[];
  /**
   * Types of the fields a formula metric may read (ADR 0430) — without them a formula knows no
   * field. Only the fields of the path: in a view its fields, in a table its schema.
   */
  formelFelder?: ReadonlyMap<string, FormelTyp>;
  /** Equality filters of the data source, tokens already resolved. */
  baseFilters?: Record<string, string>;
  /** Operator filters of the data source, tokens already resolved. */
  baseWhere?: RecordFilter[];
}

export interface BuiltRecordPageSql {
  rowsSql: string;
  rowsValues: unknown[];
  countSql: string;
  countValues: unknown[];
}

/** Pushes `v` into the value list and returns the `$n` placeholder. */
function bind(values: unknown[], v: unknown): string {
  values.push(v);
  return `$${values.length}`;
}

/**
 * The fixed base of every query plus both filter layers. Returns the WHERE clause and
 * fills `values` — one build, one value array, so that row and count queries cannot
 * drift apart.
 */
export function buildRecordWhereClause(opts: RecordPageOptions, values: unknown[]): string {
  const clauses = ['TRUE'];
  clauses.push(...buildRecordWhere(opts.baseFilters, opts.baseWhere, values));

  // Header filter: substring, case-insensitive — the same promise as in the
  // SQL path. A field that is not in the column whitelist is silently skipped;
  // it can only come from a manipulated call.
  const allowed = new Set(opts.allowedFields);
  for (const f of opts.filters ?? []) {
    if (!allowed.has(f.field) || f.value === '') continue;
    clauses.push(`data->>${bind(values, f.field)} ILIKE ${bind(values, `%${f.value}%`)}`);
  }
  const eigene = (opts.where ?? []).filter((f) => allowed.has(f.field));
  clauses.push(...buildRecordWhere(undefined, eigene, values));
  return clauses.join(' AND ');
}

/**
 * Builds row and count queries. Sorting by a data field goes through `data->>$n`; the
 * direction is enum-checked and may therefore stand inline. Without a sort request it stays at
 * `updated_at DESC` — the same default as in the non-paged read path, so that an element does not
 * suddenly show a different order when switching to server mode.
 */
export function buildRecordPageSql(source: string, opts: RecordPageOptions): BuiltRecordPageSql {
  const countValues: unknown[] = [];
  const countWhere = buildRecordWhereClause(opts, countValues);
  const countSql = `SELECT count(*)::int AS total FROM ${source} r WHERE ${countWhere}`;

  const rowsValues: unknown[] = [];
  const rowsWhere = buildRecordWhereClause(opts, rowsValues);

  const allowed = new Set(opts.allowedFields);
  let orderBy = ' ORDER BY updated_at DESC';
  if (opts.sort && allowed.has(opts.sort.field)) {
    const dir = opts.sort.dir === 'desc' ? 'DESC' : 'ASC';
    // JSON value instead of text: numbers sort numerically, ISO dates chronologically (ADR 0211).
    orderBy = ` ORDER BY data->${bind(rowsValues, opts.sort.field)} ${dir}`;
  }

  const limitPh = bind(rowsValues, opts.limit);
  const offsetPh = bind(rowsValues, opts.offset);
  const rowsSql =
    `SELECT record_key, data, created_at, updated_at FROM ${source} r WHERE ${rowsWhere}` +
    `${orderBy} LIMIT ${limitPh} OFFSET ${offsetPh}`;

  return { rowsSql, rowsValues, countSql, countValues };
}

/**
 * Aggregates over the **filtered total set**, not over the page. Non-numeric cells
 * fall to NULL via regex protection instead of blowing up the query — the same tolerance as with the
 * operator filters (`record-query.ts`).
 */
export function buildRecordAggregateSql(
  source: string,
  opts: RecordPageOptions
): { sql: string; values: unknown[]; aggregates: ServerAggregate[] } | null {
  const allowed = new Set(opts.allowedFields);
  const list = (opts.aggregates ?? []).filter(
    (a) => isAggregateKind(a.kind) && (a.formel || zaehltZeilen(a) || allowed.has(a.field))
  );
  if (list.length === 0) return null;

  const values: unknown[] = [];
  const where = buildRecordWhereClause(opts, values);
  const parts = list.map((a, i) => `${kennzahlAusdruck(a, values, opts)} AS a${i}`);
  return {
    sql: `SELECT ${parts.join(', ')} FROM ${source} r WHERE ${where}`,
    values,
    aggregates: list,
  };
}

/**
 * A metric as an SQL expression — **one** place for footer metrics and groups (ADR 0429), so that
 * a table and its groups never calculate differently. Non-numeric cells become NULL.
 */
function kennzahlAusdruck(
  a: ServerAggregate,
  values: unknown[],
  opts: Pick<RecordPageOptions, 'formelFelder'> = {}
): string {
  // The kind is written into the statement as text. Both callers drop an unknown kind beforehand;
  // this is the place that must never trust them (ADR 0623).
  if (!isAggregateKind(a.kind)) throw new Error('Unknown metric kind');
  if (a.formel) {
    // A computed metric (ADR 0430, E41): the same formula language and the same translator as
    // the rules on the record. Field names and text are bound values, never part of the SQL text.
    const typen = opts.formelFelder ?? new Map<string, FormelTyp>();
    const ausdruck = formelAlsSql(
      a.formel,
      typen,
      {
        spalte: (name) => getypteSpalte(bind(values, name), typen.get(name) ?? 'text'),
        text: (wert) => `${bind(values, wert)}::text`,
      },
      a.kind === 'count' ? undefined : 'zahl'
    );
    return `${a.kind}(${ausdruck})`;
  }
  if (zaehltZeilen(a)) return 'count(*)';
  const ph = bind(values, a.field);
  if (a.kind === 'count') return `count(data->>${ph})`;
  const numeric = `(CASE WHEN data->>${ph} ~ '^-?[0-9]+(\\.[0-9]+)?$' THEN (data->>${ph})::numeric END)`;
  return `${a.kind}(${numeric})`;
}

/**
 * A field from the JSON projection with the type the formula expects. What does not fit becomes empty —
 * the same tolerance as with the metrics over fields.
 */
function getypteSpalte(ph: string, typ: FormelTyp): string {
  switch (typ) {
    case 'zahl':
      return `(CASE WHEN data->>${ph} ~ '^-?[0-9]+(\\.[0-9]+)?$' THEN (data->>${ph})::numeric END)`;
    case 'datum':
      return `(CASE WHEN data->>${ph} ~ '^[0-9]{4}-[0-9]{2}-[0-9]{2}' THEN left(data->>${ph}, 10)::date END)`;
    case 'wahrheit':
      return `(CASE WHEN data->>${ph} IN ('true', 'false') THEN (data->>${ph})::boolean END)`;
    case 'zeitpunkt':
      return `(CASE WHEN data->>${ph} ~ '^[0-9]{4}-[0-9]{2}-[0-9]{2}T' THEN (data->>${ph})::timestamptz END)`;
    default:
      return `(data->>${ph})`;
  }
}

/** Group by **one** field (ADR 0429, E36) — for date fields optionally per month/quarter/year. */
export interface RecordGroupBy {
  field: string;
  bucket?: 'month' | 'quarter' | 'year';
}

/** An answer does not return more groups than this — the rest is counted, not concealed. */
export const MAX_GROUPS = 50;

const BUCKET_FORMAT: Record<NonNullable<RecordGroupBy['bucket']>, string> = {
  month: 'YYYY-MM',
  quarter: 'YYYY-"Q"Q',
  year: 'YYYY',
};

export interface RecordGroup {
  /** The value that was grouped by — `null` for “without value”. */
  key: string | null;
  count: number;
  aggregates?: Record<string, number | null>;
}

/**
 * Groups over the **filtered total set** (the same filter layers as page and footer). Sorted
 * by the first metric, otherwise by count, descending; at most `max` groups. The total number
 * of groups comes from the same query (`count(*) OVER ()`), so that “capped” is honest.
 */
export function buildRecordGroupSql(
  source: string,
  opts: RecordPageOptions,
  group: RecordGroupBy,
  max = MAX_GROUPS
): { sql: string; values: unknown[]; aggregates: ServerAggregate[] } | null {
  const allowed = new Set(opts.allowedFields);
  if (!allowed.has(group.field)) return null;
  const list = (opts.aggregates ?? []).filter(
    (a) => isAggregateKind(a.kind) && (a.formel || zaehltZeilen(a) || allowed.has(a.field))
  );
  const values: unknown[] = [];
  const where = buildRecordWhereClause(opts, values);
  const gf = bind(values, group.field);
  const key = group.bucket
    ? `(CASE WHEN data->>${gf} ~ '^[0-9]{4}-[0-9]{2}-[0-9]{2}' ` +
      `THEN to_char(left(data->>${gf}, 10)::date, '${BUCKET_FORMAT[group.bucket]}') END)`
    : `(data->>${gf})`;
  const parts = list.map((a, i) => `, ${kennzahlAusdruck(a, values, opts)} AS a${i}`).join('');
  const order = list.length > 0 ? 'a0 DESC NULLS LAST, g' : 'n DESC, g';
  const lim = bind(values, max);
  return {
    sql:
      `SELECT ${key} AS g, count(*) AS n${parts}, count(*) OVER () AS gruppen ` +
      `FROM ${source} r WHERE ${where} GROUP BY 1 ORDER BY ${order} LIMIT ${lim}`,
    values,
    aggregates: list,
  };
}

/** Groups of a table — `null` if the field is not groupable (not in the whitelist). */
export async function queryRecordGroups(
  appId: number,
  collection: string,
  opts: RecordPageOptions,
  group: RecordGroupBy
): Promise<{ groups: RecordGroup[]; groupCount: number } | null> {
  const table = await resolveCollectionTable(pool, appId, collection, 'read');
  if (!table) return { groups: [], groupCount: 0 };
  return queryRecordGroupsAus(recordSource(table), opts, group);
}

/** Like `queryRecordGroups`, over a ready-made source — e.g. one with joined-in paths (ADR 0430). */
export async function queryRecordGroupsAus(
  source: string,
  opts: RecordPageOptions,
  group: RecordGroupBy
): Promise<{ groups: RecordGroup[]; groupCount: number } | null> {
  const built = buildRecordGroupSql(source, opts, group);
  if (!built) return null;
  const res = await pool.query(built.sql, built.values);
  const rows = res.rows as Array<Record<string, unknown>>;
  return {
    groupCount: Number(rows[0]?.['gruppen'] ?? 0),
    groups: rows.map((r) => {
      const aggregates: Record<string, number | null> = {};
      built.aggregates.forEach((a, i) => {
        const raw = r[`a${i}`];
        aggregates[aggregateKey(a)] = raw === null || raw === undefined ? null : Number(raw);
      });
      return {
        key: r['g'] === null || r['g'] === undefined ? null : String(r['g']),
        count: Number(r['n'] ?? 0),
        ...(built.aggregates.length > 0 ? { aggregates } : {}),
      };
    }),
  };
}

/** A page from the record store: flat rows like the `record` data source, plus total count. */
export async function queryRecordPage(
  appId: number,
  collection: string,
  opts: RecordPageOptions
): Promise<{ rows: RecordRow[]; total: number; aggregates?: Record<string, number | null> }> {
  const table = await resolveCollectionTable(pool, appId, collection, 'read');
  if (!table) return { rows: [], total: 0 };
  return queryRecordPageAus(recordSource(table), opts);
}

/** Like `queryRecordPage`, over a ready-made source — e.g. one with joined-in paths (ADR 0430). */
export async function queryRecordPageAus(
  source: string,
  opts: RecordPageOptions
): Promise<{ rows: RecordRow[]; total: number; aggregates?: Record<string, number | null> }> {
  const built = buildRecordPageSql(source, opts);
  const rowsResult = await pool.query(built.rowsSql, built.rowsValues);
  const countResult = await pool.query<{ total: number }>(built.countSql, built.countValues);

  // The same flattening as `queryRecords`: spread `data` first, then set key and timestamps
  // — a data field named `record_key` is deliberately overwritten by the real key.
  const rows: RecordRow[] = rowsResult.rows.map((r) => ({
    ...((r.data as Record<string, unknown> | null) ?? {}),
    record_key: r.record_key as string,
    _createdAt: new Date(r.created_at as string).toISOString(),
    _updatedAt: new Date(r.updated_at as string).toISOString(),
  }));

  const aggregates = await runRecordAggregates(source, opts);
  return {
    rows,
    total: Number(countResult.rows[0]?.total ?? 0),
    ...(aggregates ? { aggregates } : {}),
  };
}

/**
 * If the aggregate query fails, the result stays empty instead of dragging the whole page down — an
 * empty footer is an honest statement, an error at this point would be disproportionate
 * (the same rule as in the SQL path).
 */
async function runRecordAggregates(
  source: string,
  opts: RecordPageOptions
): Promise<Record<string, number | null> | undefined> {
  const built = buildRecordAggregateSql(source, opts);
  if (!built) return undefined;
  try {
    const result = await pool.query(built.sql, built.values);
    const row = (result.rows[0] ?? {}) as Record<string, unknown>;
    const out: Record<string, number | null> = {};
    built.aggregates.forEach((a, i) => {
      const raw = row[`a${i}`];
      out[aggregateKey(a)] = raw === null || raw === undefined ? null : Number(raw);
    });
    return out;
  } catch {
    return Object.fromEntries(built.aggregates.map((a) => [aggregateKey(a), null]));
  }
}

/**
 * Option values of the `select` header filters over the **entire** filtered data set.
 *
 * Without this branch a select filter in server mode showed only the values of the loaded page —
 * that is, exactly those that are visible anyway. A filter that only offers what is already there
 * is none.
 */
export async function queryRecordDistinctValues(
  appId: number,
  collection: string,
  opts: RecordPageOptions & { fields: string[]; valueLimit: number }
): Promise<Record<string, string[]>> {
  const table = await resolveCollectionTable(pool, appId, collection, 'read');
  if (!table) return {};
  return queryRecordDistinctValuesAus(recordSource(table), opts);
}

/** Like `queryRecordDistinctValues`, over a ready-made source — e.g. one with joined-in labels (ADR 0601). */
export async function queryRecordDistinctValuesAus(
  source: string,
  opts: RecordPageOptions & { fields: string[]; valueLimit: number }
): Promise<Record<string, string[]>> {
  const allowed = new Set(opts.allowedFields);
  const out: Record<string, string[]> = {};
  for (const field of opts.fields) {
    if (!allowed.has(field)) continue;
    const values: unknown[] = [];
    // The own filter does not count (ADR 0260) — otherwise it could no longer be loosened.
    const others = (opts.filters ?? []).filter((f) => f.field !== field);
    const where = buildRecordWhereClause({ ...opts, filters: others }, values);
    const fieldPh = bind(values, field);
    const limitPh = bind(values, opts.valueLimit);
    const sql =
      `SELECT DISTINCT data->>${fieldPh} AS value FROM ${source} r WHERE ${where}` +
      ` AND data->>${fieldPh} IS NOT NULL ORDER BY 1 LIMIT ${limitPh}`;
    const result = await pool.query<{ value: string | null }>(sql, values);
    out[field] = result.rows.map((r) => String(r.value ?? ''));
  }
  return out;
}
