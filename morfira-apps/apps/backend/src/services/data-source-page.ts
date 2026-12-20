import { resolveSqlTokens } from '@morfira/token-resolver';
import type { ContextTree } from '@morfira/types';
import type { RecordFilter } from '@morfira/zod-schemas';
import { queryReadOnly } from '../db/pool.js';
import { assertReadOnly } from './connectors/guards.js';

/**
 * Server-side paging/sorting/filtering for the `table` element (T6). The element's already
 * resolved base SQL is wrapped as a subquery `SELECT * FROM (<base>) _t [WHERE …] [ORDER BY …]
 * LIMIT $ OFFSET $`, plus a matching `count(*)`. **Injection-safe by construction:** every
 * sort/filter `field` must pass the identifier regex AND be in the element's column whitelist;
 * all values stay bound `$n` parameters. Scope: **local SQL data sources only** (no external
 * connector dialects — ILIKE/`::text` are Postgres-specific). The SQL builders are pure + tested.
 */
export interface ServerSort {
  field: string;
  dir: 'asc' | 'desc';
}

export interface ServerFilter {
  field: string;
  value: string;
}

/** A footer aggregate that is to run over the **entire** filtered set (not over the page). */
export interface ServerAggregate {
  /**
   * The field — for a formula metric its name (key `<name>:<kind>`), for `count` without a field
   * {@link ZEILEN} (key `*:count`).
   */
  field: string;
  kind: 'sum' | 'avg' | 'min' | 'max' | 'count';
  /**
   * A computed metric (ADR 0430, E41): formula of the formula language over the fields of the path.
   * Only the record path computes it; a SQL view rejects it beforehand.
   */
  formel?: string;
}

/**
 * "Count rows" (finding B15, spike V9): `{ kind: 'count' }` without a field is the form an agent
 * tries first. It counts the rows of the filtered set — like `count(*)` — and is bound to no
 * field boundary, because it reads no value.
 */
export const ZEILEN = '*';

/** Whether a metric counts the rows instead of computing over a field. */
export function zaehltZeilen(a: ServerAggregate): boolean {
  return a.kind === 'count' && a.field === ZEILEN && !a.formel;
}

export interface PageQueryOptions {
  allowedFields: string[];
  limit: number;
  offset: number;
  sort?: ServerSort;
  filters?: ServerFilter[];
  /**
   * Operator filters (`eq`, `ne`, `gte` …) — unlike the substring `filters` of the table headers
   * they compare literally and in the column's type. The user assistant needs them for periods
   * and exclusions (ADR 0249); the same whitelist as for `filters`.
   */
  where?: RecordFilter[];
  aggregates?: ServerAggregate[];
}

export interface BuiltPageSql {
  rowsSql: string;
  rowsValues: unknown[];
  countSql: string;
  countValues: unknown[];
}

/** SQL identifier safe for quoting (defence in depth on top of the column whitelist). */
const IDENT = /^[A-Za-z_][A-Za-z0-9_]*$/;

function quoteIdent(field: string): string {
  return `"${field.replace(/"/g, '""')}"`;
}

function isAllowed(field: string, allowed: Set<string>): boolean {
  return IDENT.test(field) && allowed.has(field);
}

/**
 * An operator condition against the **typed** column of the subquery. The value stays a
 * bound parameter without a type annotation; Postgres infers the type from the column — `datum >= $1`
 * compares as a date, `betrag > $1` as a number. If the value does not fit the type, the query fails
 * loudly instead of silently finding nothing.
 */
function operatorCondition(f: RecordFilter, values: unknown[], startIndex: number): string | null {
  const col = `_t.${quoteIdent(f.field)}`;
  const bind = (v: unknown): string => {
    values.push(v);
    return `$${startIndex + values.length}`;
  };
  const list = (Array.isArray(f.value) ? f.value : [f.value]).map(String);
  switch (f.op) {
    case 'is_null':
      return `${col} IS NULL`;
    case 'not_null':
      return `${col} IS NOT NULL`;
    case 'eq':
      return f.value === null || f.value === undefined
        ? `${col} IS NULL`
        : `${col} = ${bind(String(f.value))}`;
    case 'ne':
      return f.value === null || f.value === undefined
        ? `${col} IS NOT NULL`
        : `${col} IS DISTINCT FROM ${bind(String(f.value))}`;
    case 'gt':
    case 'gte':
    case 'lt':
    case 'lte': {
      const op = { gt: '>', gte: '>=', lt: '<', lte: '<=' }[f.op];
      return `${col} ${op} ${bind(String(f.value ?? ''))}`;
    }
    case 'between': {
      if (list.length !== 2) return null;
      return `${col} BETWEEN ${bind(list[0])} AND ${bind(list[1])}`;
    }
    case 'in':
      return `${col} = ANY(${bind(list)})`;
    case 'nin':
      return `NOT (${col} = ANY(${bind(list)}))`;
    case 'like':
      return `${col}::text LIKE ${bind(String(f.value ?? ''))}`;
    case 'ilike':
      return `${col}::text ILIKE ${bind(String(f.value ?? ''))}`;
    default:
      return null;
  }
}

/**
 * Builds the optional `WHERE` clause (AND of case-insensitive substring matches, plus the operator
 * filters in `where`) + its values.
 */
export function buildWhere(
  filters: ServerFilter[],
  allowed: Set<string>,
  startIndex: number,
  where: RecordFilter[] = []
): { clause: string; values: unknown[] } {
  const parts: string[] = [];
  const values: unknown[] = [];
  for (const f of filters) {
    if (!isAllowed(f.field, allowed) || f.value === '') continue;
    values.push(`%${f.value}%`);
    parts.push(`_t.${quoteIdent(f.field)}::text ILIKE $${startIndex + values.length}`);
  }
  for (const f of where) {
    if (!isAllowed(f.field, allowed)) continue;
    const clause = operatorCondition(f, values, startIndex);
    if (clause) parts.push(clause);
  }
  return { clause: parts.length > 0 ? ` WHERE ${parts.join(' AND ')}` : '', values };
}

/** Builds the optional `ORDER BY` clause for a single whitelisted column. */
export function buildOrderBy(sort: ServerSort | undefined, allowed: Set<string>): string {
  if (!sort || !isAllowed(sort.field, allowed)) return '';
  const dir = sort.dir === 'desc' ? 'DESC' : 'ASC';
  return ` ORDER BY _t.${quoteIdent(sort.field)} ${dir}`;
}

/**
 * The metric kinds. A kind is the **only** word of a caller that becomes part of the SQL text
 * (`sum(…)`), so it is one of these five or it is nothing — checked where the text is written, not
 * only where the request comes in (ADR 0623).
 */
const AGGREGATE_KINDS: ReadonlySet<string> = new Set(['sum', 'avg', 'min', 'max', 'count']);

export function isAggregateKind(kind: unknown): kind is ServerAggregate['kind'] {
  return typeof kind === 'string' && AGGREGATE_KINDS.has(kind);
}

/**
 * Aggregate query over the **filtered total set**. Without it, in server-side operation the footer
 * computes over the loaded page and thereby claims a grand total it
 * does not know — a wrong number that does not reveal itself as wrong.
 *
 * The columns are named `a0`, `a1`, … instead of after their field: the caller maps via the index,
 * so that no field name travels into the response as an identifier. Numerically, computation is
 * via `::numeric` (as in the client, which discards non-numbers); `count` counts rows, not values —
 * likewise as in the client.
 */
export function buildAggregateSql(
  baseText: string,
  baseValues: unknown[],
  opts: PageQueryOptions
): { sql: string; values: unknown[]; aggregates: ServerAggregate[] } | null {
  const allowed = new Set(opts.allowedFields);
  const wanted = (opts.aggregates ?? []).filter(
    (a) => isAggregateKind(a.kind) && (zaehltZeilen(a) || isAllowed(a.field, allowed))
  );
  if (wanted.length === 0) return null;

  const where = buildWhere(opts.filters ?? [], allowed, baseValues.length, opts.where);
  const selects = wanted.map((a, i) =>
    a.kind === 'count'
      ? `count(*)::float8 AS "a${i}"`
      : `${a.kind}((_t.${quoteIdent(a.field)})::numeric)::float8 AS "a${i}"`
  );
  return {
    sql: `SELECT ${selects.join(', ')} FROM (${baseText}) _t${where.clause}`,
    values: [...baseValues, ...where.values],
    aggregates: wanted,
  };
}

/**
 * Value pool of a column for a `select` filter — **without** its own filter: whoever wants to make
 * a choice must also see the values that the current filter just excludes,
 * otherwise a filter can no longer be loosened. The `filters` of the **other** columns apply only
 * for dependent filters (ADR 0260); without them it is the full pool.
 */
export function buildDistinctSql(
  baseText: string,
  baseValues: unknown[],
  field: string,
  allowed: Set<string>,
  limit: number,
  filters: ServerFilter[] = []
): { sql: string; values: unknown[] } | null {
  if (!isAllowed(field, allowed)) return null;
  const col = `_t.${quoteIdent(field)}`;
  const others = buildWhere(
    filters.filter((f) => f.field !== field),
    allowed,
    baseValues.length
  );
  const narrow = others.clause === '' ? '' : ` AND ${others.clause.replace(/^ WHERE /, '')}`;
  return {
    sql:
      `SELECT DISTINCT ${col}::text AS value FROM (${baseText}) _t ` +
      `WHERE ${col} IS NOT NULL AND ${col}::text <> ''${narrow} ` +
      `ORDER BY 1 LIMIT $${baseValues.length + others.values.length + 1}`,
    values: [...baseValues, ...others.values, limit],
  };
}

/** Wraps the resolved base SQL into a paged rows query plus a matching count query. */
export function buildPagedSql(
  baseText: string,
  baseValues: unknown[],
  opts: PageQueryOptions
): BuiltPageSql {
  const allowed = new Set(opts.allowedFields);
  const where = buildWhere(opts.filters ?? [], allowed, baseValues.length, opts.where);
  const orderBy = buildOrderBy(opts.sort, allowed);

  const countSql = `SELECT count(*)::int AS total FROM (${baseText}) _t${where.clause}`;
  const countValues = [...baseValues, ...where.values];

  const limitIdx = countValues.length + 1;
  const rowsSql = `SELECT * FROM (${baseText}) _t${where.clause}${orderBy} LIMIT $${limitIdx} OFFSET $${limitIdx + 1}`;
  const rowsValues = [...baseValues, ...where.values, opts.limit, opts.offset];

  return { rowsSql, rowsValues, countSql, countValues };
}

/**
 * Resolves the element's base SQL with the page context and runs the paged + count queries
 * against the local read-only pool. Returns `null` when the data source is not a local SQL
 * source (server mode is unsupported there — caller responds accordingly).
 */
export async function runPagedDataSourceQuery(
  dataSource: Record<string, unknown> | null,
  context: ContextTree,
  isAdmin: boolean,
  opts: PageQueryOptions
): Promise<{ rows: unknown[]; total: number; aggregates?: Record<string, number | null> } | null> {
  const base = resolveLocalSqlBase(dataSource, context, isAdmin);
  if (!base) return null;
  const built = buildPagedSql(base.text, base.values, opts);
  // As the app's role (ADR 0216) — the same boundary as loading the page.
  const app = { appId: Number(context.app.APP_ID) || null };

  const rowsResult = await queryReadOnly(built.rowsSql, built.rowsValues, undefined, app);
  const countResult = await queryReadOnly(built.countSql, built.countValues, undefined, app);
  const aggregates = await runAggregates(base.text, base.values, opts, app);

  return {
    rows: rowsResult.rows,
    total: Number(countResult.rows[0]?.['total'] ?? 0),
    ...(aggregates ? { aggregates } : {}),
  };
}

/** Key of an aggregate in the response — `<field>:<kind>`, as the client looks it up. */
export function aggregateKey(a: ServerAggregate): string {
  return `${a.field}:${a.kind}`;
}

/**
 * Runs the aggregate query. If it fails (typical case: sum over a text column that
 * `::numeric` does not accept), the result stays empty instead of dragging the whole page down — an
 * empty footer is an honest statement, an error message at this spot would be disproportionate.
 */
async function runAggregates(
  baseText: string,
  baseValues: unknown[],
  opts: PageQueryOptions,
  app: { appId: number | null }
): Promise<Record<string, number | null> | undefined> {
  const built = buildAggregateSql(baseText, baseValues, opts);
  if (!built) return undefined;
  try {
    const result = await queryReadOnly(built.sql, built.values, undefined, app);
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

/** Shared preamble: only local SQL sources, tokens bound, read-only enforced. */
function resolveLocalSqlBase(
  dataSource: Record<string, unknown> | null,
  context: ContextTree,
  isAdmin: boolean
): { text: string; values: unknown[] } | null {
  if (!dataSource) return null;
  // Local SQL only: an external connector carries a connectionId and a foreign dialect.
  if (dataSource['type'] !== 'sql' || dataSource['connectionId'] !== undefined) return null;
  const rawQuery = dataSource['query'] as string | undefined;
  if (!rawQuery) return null;

  const { text, values } = resolveSqlTokens(rawQuery, context, isAdmin);
  assertReadOnly(text);
  return { text, values };
}

/**
 * Value pool per field for the `select` filters of a server-side loaded table. Without it
 * the filter selection offers only the values of the loaded page — exactly those you
 * already see anyway.
 */
export async function runDistinctValuesQuery(
  dataSource: Record<string, unknown> | null,
  context: ContextTree,
  isAdmin: boolean,
  opts: { fields: string[]; allowedFields: string[]; limit: number; filters?: ServerFilter[] }
): Promise<Record<string, string[]> | null> {
  const base = resolveLocalSqlBase(dataSource, context, isAdmin);
  if (!base) return null;
  const allowed = new Set(opts.allowedFields);
  const out: Record<string, string[]> = {};
  for (const field of opts.fields) {
    const built = buildDistinctSql(
      base.text,
      base.values,
      field,
      allowed,
      opts.limit,
      opts.filters
    );
    if (!built) continue;
    const result = await queryReadOnly(built.sql, built.values, undefined, {
      appId: Number(context.app.APP_ID) || null,
    });
    out[field] = result.rows.map((r) => String((r as Record<string, unknown>)['value'] ?? ''));
  }
  return out;
}
