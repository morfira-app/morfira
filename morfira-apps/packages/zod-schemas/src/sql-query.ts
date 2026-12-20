import { z } from 'zod';

/**
 * Visual multi-table query model for the graphical SQL builder.
 *
 * Pure data model — SQL generation (`buildSql`) lives in the frontend
 * (`features/sql/build-sql.ts`) and is dialect-dependent. The model itself is
 * dialect-neutral; it describes only the structure (tables, joins, columns,
 * filters, grouping, sorting) from which SQL is generated per dialect.
 *
 * Token templates (`${scope.KEY}`) may appear as filter/column values —
 * they are resolved server-side only at execution time (read-only path).
 */

// `full`/`cross` since model v2 (ADR 0206). `cross` carries no condition (`on` empty).
export const sqlJoinTypeSchema = z.enum(['inner', 'left', 'right', 'full', 'cross']);
export type SqlJoinType = z.infer<typeof sqlJoinTypeSchema>;

export const sqlAggregateSchema = z.enum(['count', 'sum', 'avg', 'min', 'max']);
export type SqlAggregate = z.infer<typeof sqlAggregateSchema>;

export const sqlFilterOpSchema = z.enum([
  '=',
  '!=',
  '<',
  '<=',
  '>',
  '>=',
  'like',
  'ilike',
  'not like',
  'in',
  'not in',
  'between',
  'is null',
  'is not null',
]);
export type SqlFilterOp = z.infer<typeof sqlFilterOpSchema>;

const sqlTableRefSchema = z.object({
  table: z.string().min(1),
  alias: z.string().optional(),
  // Optional DB schema (e.g. `app`/`core`/`public`) for cross-schema sources like the
  // admin DB console. Only the FROM/JOIN clause is qualified with it (`"app"."application"`);
  // the column/join qualifier stays the dot-free `alias || table`. If missing, the behavior is
  // unchanged (single-schema sources, e.g. the sql-builder element).
  schema: z.string().optional(),
});

const sqlJoinSchema = z.object({
  type: sqlJoinTypeSchema,
  table: z.string().min(1),
  alias: z.string().optional(),
  schema: z.string().optional(),
  // Equality pairs, chained with `AND`. Empty only for `cross` (model v2).
  on: z.array(z.object({ left: z.string().min(1), right: z.string().min(1) })).default([]),
});

const sqlSelectColumnSchema = z.object({
  expr: z.string().min(1),
  alias: z.string().optional(),
  aggregate: sqlAggregateSchema.optional(),
});

const sqlFilterSchema = z.object({
  column: z.string().min(1),
  op: sqlFilterOpSchema,
  // Unused for `is null`/`is not null`; comma-separated for `in`/`not in`; for `between` the
  // lower bound (upper bound in `value2`).
  value: z.string().optional(),
  value2: z.string().optional(),
});
/** A condition `column op value` — leaf of the criteria tree. */
export type SqlCondition = z.infer<typeof sqlFilterSchema>;

/**
 * A freely written expression that is taken over verbatim — everything that is not a simple
 * condition (functions, `EXISTS`, subquery in `IN`, comparison of two columns …).
 */
const sqlRawCriterionSchema = z.object({ expr: z.string().min(1) });
export type SqlRawCriterion = z.infer<typeof sqlRawCriterionSchema>;

/** An AND/OR group or a negation — the inner nodes of the criteria tree. */
export interface SqlCriterionGroup {
  op: 'and' | 'or' | 'not';
  items: SqlCriterion[];
}
export type SqlCriterion = SqlCondition | SqlRawCriterion | SqlCriterionGroup;

const sqlCriterionGroupSchema: z.ZodType<SqlCriterionGroup> = z.lazy(() =>
  z.object({ op: z.enum(['and', 'or', 'not']), items: z.array(sqlCriterionSchema) })
);

/**
 * Criteria as a **tree** (model v2, ADR 0206): `WHERE`/`HAVING` with AND, OR, NOT and parentheses.
 * The flat `filters` list (v1) stays readable and means an AND group (`effectiveWhere`).
 */
export const sqlCriterionSchema: z.ZodType<SqlCriterion> = z.lazy(() =>
  z.union([sqlCriterionGroupSchema, sqlFilterSchema, sqlRawCriterionSchema])
);

/** Distinguishes the three node kinds of the criteria tree. */
export function isCriterionGroup(c: SqlCriterion): c is SqlCriterionGroup {
  return 'items' in c;
}
export function isRawCriterion(c: SqlCriterion): c is SqlRawCriterion {
  return 'expr' in c && !('column' in c);
}

/**
 * Query type (model v3, ADR 0220) — as in Access: select, update, append, delete. If missing =
 * select. Action queries exist only in the `write` step of an action, never in data sources.
 */
export const sqlQueryKindSchema = z.enum(['select', 'update', 'insert', 'delete']);
export type SqlQueryKind = z.infer<typeof sqlQueryKindSchema>;

/** `SET column = expression` — the expression verbatim (number, `'text'`, field, calculation, token). */
const sqlSetSchema = z.object({ column: z.string().min(1), value: z.string() });

/**
 * Target of an append query: `INSERT INTO table (columns) SELECT …` — the target's columns are
 * parallel to `columns` (per field of the grid “Anfügen an” (append to)). With `values` instead of a query a
 * single row `VALUES (…)`: then the `columns` are the values, `from`/`where` do not apply.
 */
const sqlInsertTargetSchema = z.object({
  table: z.string(),
  schema: z.string().optional(),
  columns: z.array(z.string().min(1)).default([]),
  values: z.boolean().optional(),
});

const sqlOrderSchema = z.object({
  column: z.string().min(1),
  dir: z.enum(['asc', 'desc']).default('asc'),
});

export const sqlQueryModelSchema = z.object({
  from: sqlTableRefSchema,
  joins: z.array(sqlJoinSchema).default([]),
  columns: z.array(sqlSelectColumnSchema).default([]),
  /** `SELECT DISTINCT` (model v2). */
  distinct: z.boolean().optional(),
  /** v1: flat AND list. Applies only as long as `where` is missing (`effectiveWhere`). */
  filters: z.array(sqlFilterSchema).default([]),
  /** v2: criteria tree for `WHERE` — takes precedence over `filters`. */
  where: sqlCriterionSchema.optional(),
  groupBy: z.array(z.string().min(1)).default([]),
  /** v2: criteria for `HAVING` (expressions like `SUM(amount)` go in `column`). */
  having: sqlCriterionSchema.optional(),
  orderBy: z.array(sqlOrderSchema).default([]),
  limit: z.number().int().positive().optional(),
  /** v2: skipped rows (`OFFSET`). */
  offset: z.number().int().nonnegative().optional(),
  // Pure diagram presentation: position per table reference (alias||table) in the graphical
  // canvas editor (MS-Access-style drag-and-drop view). `buildSql` ignores the field —
  // it affects only the layout of the table boxes, not the generated SQL.
  layout: z.record(z.object({ x: z.number(), y: z.number() })).optional(),
  /** v3: query type (ADR 0220). For `update`/`delete`, `from` is the target table. */
  kind: sqlQueryKindSchema.optional(),
  /** v3: assignments of an update query. */
  set: z.array(sqlSetSchema).optional(),
  /** v3: target of an append query. */
  into: sqlInsertTargetSchema.optional(),
});

export type SqlQueryModel = z.infer<typeof sqlQueryModelSchema>;

/**
 * The applicable `WHERE` criteria of a model: the tree (v2) or — for saved v1 models —
 * the flat list as an AND group. `undefined` if nothing is filtered.
 */
export function effectiveWhere(model: SqlQueryModel): SqlCriterion | undefined {
  if (model.where) return model.where;
  if (model.filters.length === 0) return undefined;
  return { op: 'and', items: model.filters };
}
