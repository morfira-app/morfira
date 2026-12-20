import {
  effectiveWhere,
  isCriterionGroup,
  isRawCriterion,
  type SqlCondition,
  type SqlCriterion,
  type SqlQueryModel,
} from '@morfira/zod-schemas';
import type { SqlBuilderDialect } from './dialect.js';

/**
 * Pure SQL generation from the visual query model — unit-tested, dialect-dependent.
 *
 * Deliberately conservative: table names are quoted dialect-correctly, column/filter expressions
 * however are taken over **verbatim** (they may contain qualifiers `alias.col`, functions
 * `COUNT(*)` or tokens `${page.elements.x.value}`). Filter values are inserted numerically bare or
 * otherwise single-quoted; tokens wrapped in quotes are bound by the server-side `resolveSqlTokens`
 * as `$n` (no string concatenation of client values). The result is read-only (a plain SELECT) —
 * except for an action query (model v3, ADR 0220: `UPDATE`/`INSERT`/`DELETE`), which exists only
 * in the `write` step.
 */

const AGG: Record<string, string> = {
  count: 'COUNT',
  sum: 'SUM',
  avg: 'AVG',
  min: 'MIN',
  max: 'MAX',
};

const NUMERIC = /^-?\d+(\.\d+)?$/;

/** Numbers stay bare; everything else is single-quoted (so the resolver can bind embedded tokens). */
function formatValue(raw: string): string {
  const v = raw.trim();
  if (v === '') return "''";
  if (NUMERIC.test(v)) return v;
  return `'${v.replaceAll("'", "''")}'`;
}

function tableRef(
  table: string,
  alias: string | undefined,
  d: SqlBuilderDialect,
  schema?: string
): string {
  // Schema-qualified only in the FROM/JOIN clause; every part quoted dialect-correctly
  // (`"app"."application"`). The column/join qualifier stays the dot-free `alias || table`.
  const quoted = schema ? `${d.quote(schema)}.${d.quote(table)}` : d.quote(table);
  return alias ? `${quoted} ${d.quote(alias)}` : quoted;
}

function selectList(model: SqlQueryModel): string {
  if (model.columns.length === 0) return '*';
  return model.columns
    .map((c) => {
      const inner = c.aggregate ? `${AGG[c.aggregate] ?? 'COUNT'}(${c.expr})` : c.expr;
      return c.alias ? `${inner} AS ${c.alias}` : inner;
    })
    .join(', ');
}

/** `ILIKE` only where the dialect has it — elsewhere `LIKE` (case-insensitive by collation there). */
function operator(op: string, dialect: SqlBuilderDialect): string {
  return op === 'ilike' && !dialect.supportsIlike ? 'LIKE' : op.toUpperCase();
}

/** A comma list for `IN (…)` — each item formatted like a single value. */
function valueList(raw: string): string {
  return raw
    .split(',')
    .map((v) => formatValue(v))
    .join(', ');
}

function conditionSql(f: SqlCondition, dialect: SqlBuilderDialect): string {
  if (f.op === 'is null') return `${f.column} IS NULL`;
  if (f.op === 'is not null') return `${f.column} IS NOT NULL`;
  const value = f.value ?? '';
  if (f.op === 'in') return `${f.column} IN (${valueList(value)})`;
  if (f.op === 'not in') return `${f.column} NOT IN (${valueList(value)})`;
  if (f.op === 'between') {
    return `${f.column} BETWEEN ${formatValue(value)} AND ${formatValue(f.value2 ?? '')}`;
  }
  return `${f.column} ${operator(f.op, dialect)} ${formatValue(value)}`;
}

/** A raw expression containing AND/OR must keep its own precedence inside a group. */
const NEEDS_PARENS = /\s(or|and)\s/i;

/**
 * Renders a criterion tree (Modell v2). Nested groups get parentheses, the top level does not; a
 * top-level AND keeps the line layout of v1 (`WHERE a\n  AND b`). Empty groups vanish.
 */
function criterionSql(c: SqlCriterion, dialect: SqlBuilderDialect, top: boolean): string {
  if (isCriterionGroup(c)) {
    const parts = c.items.map((x) => criterionSql(x, dialect, false)).filter((x) => x !== '');
    if (parts.length === 0) return '';
    if (c.op === 'not') return `NOT (${parts.join(' AND ')})`;
    const sep = c.op === 'and' ? (top ? '\n  AND ' : ' AND ') : top ? '\n   OR ' : ' OR ';
    const joined = parts.join(sep);
    return !top && parts.length > 1 ? `(${joined})` : joined;
  }
  if (isRawCriterion(c)) return !top && NEEDS_PARENS.test(c.expr) ? `(${c.expr})` : c.expr;
  return conditionSql(c, dialect);
}

function joinSql(type: string): string {
  return type === 'full' ? 'FULL JOIN' : `${type.toUpperCase()} JOIN`;
}

/** `WHERE …` of an action query — the same presentation as for the selection. */
function whereClause(model: SqlQueryModel, dialect: SqlBuilderDialect): string {
  const where = effectiveWhere(model);
  const text = where ? criterionSql(where, dialect, true) : '';
  return text ? `\nWHERE ${text}` : '';
}

/**
 * Action queries (ADR 0220). Columns and values stand there verbatim as in the selection — `SET`
 * values are expressions (`'text'`, number, field, calculation, token), just like Access's
 * “Aktualisieren auf” (Update to).
 */
function actionSql(model: SqlQueryModel, dialect: SqlBuilderDialect): string {
  const target = tableRef(model.from.table, model.from.alias, dialect, model.from.schema);
  if (model.kind === 'update') {
    const set = (model.set ?? []).map((s) => `${s.column} = ${s.value}`).join(', ');
    return `UPDATE ${target}\nSET ${set}${whereClause(model, dialect)}`;
  }
  if (model.kind === 'delete') return `DELETE FROM ${target}${whereClause(model, dialect)}`;
  const into = model.into ?? { table: '', columns: [] };
  const intoRef = tableRef(into.table, undefined, dialect, into.schema);
  const cols = into.columns.length > 0 ? ` (${into.columns.join(', ')})` : '';
  if (into.values) {
    return `INSERT INTO ${intoRef}${cols}\nVALUES (${model.columns.map((c) => c.expr).join(', ')})`;
  }
  const source: SqlQueryModel = { ...model };
  delete source.kind;
  delete source.into;
  delete source.set;
  return `INSERT INTO ${intoRef}${cols}\n${buildSql(source, dialect)}`;
}

export function buildSql(model: SqlQueryModel, dialect: SqlBuilderDialect): string {
  if (model.kind && model.kind !== 'select') return actionSql(model, dialect);
  // T-SQL: TOP for a plain limit; OFFSET … FETCH as soon as rows are skipped (TOP and OFFSET exclude
  // each other there).
  const tsqlOffset = dialect.usesTopN && model.offset !== undefined && model.offset > 0;
  const top = dialect.usesTopN && model.limit && !tsqlOffset ? `TOP ${model.limit} ` : '';
  const distinct = model.distinct ? 'DISTINCT ' : '';
  let sql = `SELECT ${distinct}${top}${selectList(model)}\nFROM ${tableRef(model.from.table, model.from.alias, dialect, model.from.schema)}`;

  for (const join of model.joins) {
    const ref = tableRef(join.table, join.alias, dialect, join.schema);
    if (join.type === 'cross') {
      sql += `\nCROSS JOIN ${ref}`;
      continue;
    }
    const on = join.on.map((c) => `${c.left} = ${c.right}`).join(' AND ');
    sql += `\n${joinSql(join.type)} ${ref} ON ${on}`;
  }

  const where = effectiveWhere(model);
  const whereText = where ? criterionSql(where, dialect, true) : '';
  if (whereText) sql += `\nWHERE ${whereText}`;

  if (model.groupBy.length > 0) {
    sql += `\nGROUP BY ${model.groupBy.join(', ')}`;
  }
  const havingText = model.having ? criterionSql(model.having, dialect, true) : '';
  if (havingText) sql += `\nHAVING ${havingText}`;

  if (model.orderBy.length > 0) {
    const order = model.orderBy.map((o) => `${o.column} ${o.dir.toUpperCase()}`).join(', ');
    sql += `\nORDER BY ${order}`;
  } else if (tsqlOffset) {
    // OFFSET requires an ORDER BY in T-SQL — a neutral order if no sort is wanted.
    sql += '\nORDER BY (SELECT NULL)';
  }

  if (tsqlOffset) {
    sql += `\nOFFSET ${model.offset} ROWS`;
    if (model.limit) sql += `\nFETCH NEXT ${model.limit} ROWS ONLY`;
  } else if (!dialect.usesTopN) {
    if (model.limit) sql += `\nLIMIT ${model.limit}`;
    if (model.offset) {
      // MySQL/MariaDB know OFFSET only behind LIMIT — without a limit the largest possible number.
      if (!model.limit && dialect.id !== 'postgres') sql += '\nLIMIT 18446744073709551615';
      sql += `\nOFFSET ${model.offset}`;
    }
  }

  return sql;
}

/** Does the model already yield a complete statement? Otherwise the text stays as it is. */
export function isBuildable(model: SqlQueryModel): boolean {
  if (!model.from.table) return false;
  if (model.kind === 'update') return (model.set ?? []).length > 0;
  if (model.kind === 'insert') {
    const into = model.into;
    return !!into?.table && into.columns.length > 0 && into.columns.length === model.columns.length;
  }
  return true;
}

/**
 * Count query of the preview “n Zeilen betroffen” (n rows affected) (ADR 0220): the same condition
 * as the action query, read as the app's read role. `null` for a single `VALUES` row.
 */
export function countSqlFor(model: SqlQueryModel, dialect: SqlBuilderDialect): string | null {
  if (model.kind === 'insert') {
    if (model.into?.values) return null;
    const source: SqlQueryModel = { ...model };
    delete source.kind;
    delete source.into;
    return `SELECT COUNT(*) AS n FROM (\n${buildSql(source, dialect)}\n) AS _anfuegen`;
  }
  const counting: SqlQueryModel = {
    from: model.from,
    joins: [],
    columns: [{ expr: '*', aggregate: 'count', alias: 'n' }],
    filters: model.filters,
    groupBy: [],
    orderBy: [],
    ...(model.where ? { where: model.where } : {}),
  };
  return buildSql(counting, dialect);
}
