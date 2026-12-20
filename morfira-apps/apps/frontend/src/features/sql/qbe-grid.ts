import {
  effectiveWhere,
  isCriterionGroup,
  isRawCriterion,
  type SqlAggregate,
  type SqlCondition,
  type SqlCriterion,
  type SqlQueryKind,
  type SqlQueryModel,
} from '@morfira/zod-schemas';
import { parseQualified } from './sql-canvas-model.js';

/**
 * The QBE grid as in the Access query design (ADR 0208) — as a pure
 * **projection** of the query model: `modelToGrid` shows, `gridToModel` writes back. The model
 * stays the one truth (and behind it the SQL text, ADR 0206); the grid holds nothing that the
 * model does not hold too.
 *
 * Columns are fields. Rows: field · table · function (only with “Funktionen” (Functions)) · sort ·
 * show · criteria · or … The criteria read as in Access: **in one row AND, rows below each other
 * OR**. With functions this applies separately for `WHERE` (columns with grouping or “Bedingung”
 * (Condition)) and `HAVING` (columns with sum/average/… or “Ausdruck” (Expression)): one OR list of
 * their non-empty row parts.
 *
 * What does not fit this form — `NOT`, nested groups, an expression without a recognizable field —
 * stays **unchanged** as “Weitere Bedingungen” (Further conditions) (`extraWhere`/`extraHaving`)
 * and is AND-joined with the grid criteria. A condition is never reinterpreted just to make it fit
 * the grid.
 */

export type QbeFunc = 'group' | SqlAggregate | 'expr' | 'where';
export const QBE_FUNCS: QbeFunc[] = ['group', 'sum', 'avg', 'min', 'max', 'count', 'expr', 'where'];
const AGGREGATE_FUNCS = new Set<QbeFunc>(['sum', 'avg', 'min', 'max', 'count']);

export interface QbeColumn {
  /** Expression as in SQL: `a.name`, `preis * menge`, `*` (for count). */
  field: string;
  /** Displayed name (`Netto: preis * menge` → alias `Netto`). */
  alias?: string;
  /** Only with “Funktionen” (Functions) (`totals`). */
  func?: QbeFunc;
  sort?: 'asc' | 'desc';
  /** Sorted via the alias (`ORDER BY n`) instead of via the expression — as it was written. */
  sortByAlias?: boolean;
  show: boolean;
  /** One text per criteria row (`''` = empty). */
  criteria: string[];
  /** Update query: “Aktualisieren auf” (Update to) — a SQL expression (ADR 0220). */
  update?: string;
  /** Append query: “Anfügen an” (Append to) — the column of the target table (ADR 0220). */
  appendTo?: string;
}

export interface QbeGrid {
  columns: QbeColumn[];
  /** Number of criteria rows (criteria + or …), at least 1. */
  rows: number;
  /** Funktionen-Zeile an (Gruppierung, Summe, …). */
  totals: boolean;
  /** Criteria that cannot be represented in the grid — preserved verbatim. */
  extraWhere?: SqlCriterion;
  extraHaving?: SqlCriterion;
}

const AGG_SQL: Record<SqlAggregate, string> = {
  count: 'COUNT',
  sum: 'SUM',
  avg: 'AVG',
  min: 'MIN',
  max: 'MAX',
};

const NUMERIC = /^-?\d+(\.\d+)?$/;
/** A simple word (Access: text written without quotation marks) — no dot, no parenthesis. */
const PLAIN_WORD = /^[\p{L}\p{N}_ -]+$/u;

const squash = (s: string) => s.replace(/\s+/g, '').toLowerCase();

/** The expression under which a column stands in `HAVING`/`ORDER BY`. */
export function columnKey(c: Pick<QbeColumn, 'field' | 'func'>): string {
  if (c.func && AGGREGATE_FUNCS.has(c.func))
    return `${AGG_SQL[c.func as SqlAggregate]}(${c.field})`;
  return c.field;
}

function isHavingColumn(c: QbeColumn, totals: boolean): boolean {
  return totals && !!c.func && (AGGREGATE_FUNCS.has(c.func) || c.func === 'expr');
}

// ── Criteria cells ───────────────────────────────────────────────────────────────────────────────

/** How `build-sql` writes a value: number bare, otherwise in single quotation marks. */
function quoteValue(raw: string): string {
  const v = raw.trim();
  if (v === '') return "''";
  if (NUMERIC.test(v)) return v;
  return `'${v.replaceAll("'", "''")}'`;
}

/** A literal of the cell → value in the model; `null` if it is not a literal (expression, column …). */
function literalOf(text: string): string | null {
  const t = text.trim();
  const q = /^'((?:[^']|'')*)'$/s.exec(t);
  if (q) {
    const v = (q[1] ?? '').replaceAll("''", "'");
    // A text that looks like a number (`'54290'`) would come back as a number — then the cell stays
    // a verbatim expression (the same rule as when reading the SQL, `plainValue`).
    return NUMERIC.test(v.trim()) || v.trim() !== v ? null : v;
  }
  // A token without quotation marks (`= ${params.id}`) is an expression, not text — it stays SQL.
  if (NUMERIC.test(t)) return t;
  return null;
}

/** Splits `a, 'b,c', 3` at commas outside quotation marks. */
function splitList(inner: string): string[] {
  const out: string[] = [];
  let cur = '';
  let inQuote = false;
  for (let i = 0; i < inner.length; i++) {
    const ch = inner[i]!;
    if (ch === "'") {
      if (inQuote && inner[i + 1] === "'") {
        cur += "''";
        i++;
        continue;
      }
      inQuote = !inQuote;
    }
    if (ch === ',' && !inQuote) {
      out.push(cur.trim());
      cur = '';
      continue;
    }
    cur += ch;
  }
  if (cur.trim()) out.push(cur.trim());
  return out;
}

const CELL_OPS: Record<string, SqlCondition['op']> = {
  '=': '=',
  '<>': '!=',
  '!=': '!=',
  '<': '<',
  '<=': '<=',
  '>': '>',
  '>=': '>=',
};

/** A condition as the text of the criteria cell (without the field, which stands on top in the column). */
export function cellText(c: SqlCondition): string {
  const v = c.value ?? '';
  switch (c.op) {
    case 'is null':
      return 'IS NULL';
    case 'is not null':
      return 'IS NOT NULL';
    case 'in':
    case 'not in':
      return `${c.op === 'in' ? 'IN' : 'NOT IN'} (${v
        .split(',')
        .map((x) => quoteValue(x))
        .join(', ')})`;
    case 'between':
      return `BETWEEN ${quoteValue(v)} AND ${quoteValue(c.value2 ?? '')}`;
    case 'like':
    case 'ilike':
    case 'not like':
      return `${c.op.toUpperCase()} ${quoteValue(v)}`;
    case '!=':
      return `<> ${quoteValue(v)}`;
    default:
      return `${c.op} ${quoteValue(v)}`;
  }
}

/**
 * Text of a criteria cell → criterion for the column's field (`null` = empty). Values are literals
 * in `'…'`, numbers, `${…}` tokens or — as in Access — a simple word without quotation marks
 * (`Trier` means `= 'Trier'`). Everything else is an **expression** and stays verbatim SQL
 * (`> b.preis` compares with a column, not with the text “b.preis”).
 */
export function parseCell(field: string, text: string): SqlCriterion | null {
  const t = text.trim();
  if (!t || !field.trim()) return null;
  const raw = (): SqlCriterion => ({ expr: `${field} ${t}` });

  if (/^is\s+not\s+null$/i.test(t)) return { column: field, op: 'is not null' };
  if (/^is\s+null$/i.test(t)) return { column: field, op: 'is null' };

  const inMatch = /^(not\s+)?in\s*\((.*)\)$/is.exec(t);
  if (inMatch) {
    const items = splitList(inMatch[2] ?? '').map(literalOf);
    if (items.length === 0 || items.some((x) => x === null || x.includes(','))) return raw();
    return { column: field, op: inMatch[1] ? 'not in' : 'in', value: items.join(', ') };
  }
  const between = /^between\s+(.+?)\s+and\s+(.+)$/is.exec(t);
  if (between) {
    const lo = literalOf(between[1] ?? '');
    const hi = literalOf(between[2] ?? '');
    if (lo === null || hi === null) return raw();
    return { column: field, op: 'between', value: lo, value2: hi };
  }
  const like = /^(not\s+like|ilike|like)\s+(.+)$/is.exec(t);
  if (like) {
    const v = literalOf(like[2] ?? '');
    if (v === null) return raw();
    const op = (like[1] ?? '').toLowerCase().replace(/\s+/g, ' ') as SqlCondition['op'];
    return { column: field, op, value: v };
  }
  const cmp = /^(<=|>=|<>|!=|=|<|>)\s*(.+)$/s.exec(t);
  if (cmp) {
    const v = literalOf(cmp[2] ?? '');
    if (v === null) return raw();
    return { column: field, op: CELL_OPS[cmp[1] ?? '='] ?? '=', value: v };
  }
  // Without an operator: a value means equality (Access) — a literal or a simple word.
  const v = literalOf(t) ?? (PLAIN_WORD.test(t) ? t : null);
  if (v !== null) return { column: field, op: '=', value: v };
  return raw();
}

// ── Model → grid ─────────────────────────────────────────────────────────────────────────────────

type Rows = SqlCriterion[][];

/** The criteria tree as an OR list of AND rows — `null` if it does not look like that. */
function toRows(c: SqlCriterion | undefined): Rows | null {
  if (!c) return [];
  const leaf = (x: SqlCriterion) => !isCriterionGroup(x);
  if (!isCriterionGroup(c)) return [[c]];
  if (c.op === 'and') return c.items.every(leaf) ? [c.items] : null;
  if (c.op === 'or') {
    const rows: Rows = [];
    for (const item of c.items) {
      if (leaf(item)) rows.push([item]);
      else if (isCriterionGroup(item) && item.op === 'and' && item.items.every(leaf)) {
        rows.push(item.items);
      } else return null;
    }
    return rows;
  }
  return null;
}

/** Field and cell text of a leaf — `null` if no field can be recognized. */
const RAW_SPLIT =
  /^((?:[\p{L}_][\p{L}\p{N}_$]*\.)?[\p{L}_][\p{L}\p{N}_$]*|"[^"]+"(?:\."[^"]+")?)\s+(=|<>|!=|<=|>=|<|>|not\s+like\b|i?like\b|not\s+in\b|in\b|between\b|is\b)(.*)$/isu;

function leafCell(leaf: SqlCriterion, fields: string[]): { field: string; text: string } | null {
  if (!isRawCriterion(leaf)) {
    const c = leaf as SqlCondition;
    return { field: c.column, text: cellText(c) };
  }
  // An expression that begins with a field of the grid: the rest is the cell.
  const hit = fields
    .filter((f) => f && leaf.expr.startsWith(`${f} `))
    .sort((a, b) => b.length - a.length)[0];
  if (hit) return { field: hit, text: leaf.expr.slice(hit.length + 1) };
  const m = RAW_SPLIT.exec(leaf.expr);
  if (m) return { field: m[1] ?? '', text: `${m[2] ?? ''}${m[3] ?? ''}` };
  return null;
}

/** Projects the model onto the grid. */
export function modelToGrid(model: SqlQueryModel): QbeGrid {
  const kind = model.kind ?? 'select';
  const where = effectiveWhere(model);
  const totals =
    (kind === 'select' || kind === 'insert') &&
    (model.groupBy.length > 0 || model.columns.some((c) => c.aggregate) || !!model.having);

  // Update: one column per assignment (field + “Aktualisieren auf” (Update to)); delete: criteria only.
  const actionColumns: QbeColumn[] | null =
    kind === 'update'
      ? (model.set ?? []).map((s) => ({
          field: s.column,
          update: s.value,
          show: false,
          criteria: [],
        }))
      : kind === 'delete'
        ? []
        : null;
  const columns: QbeColumn[] =
    actionColumns ??
    model.columns.map((c, i) => {
      const func: QbeFunc | undefined = !totals
        ? undefined
        : c.aggregate
          ? c.aggregate
          : model.groupBy.includes(c.expr)
            ? 'group'
            : 'expr';
      const appendTo = kind === 'insert' ? model.into?.columns[i] : undefined;
      return {
        field: c.expr,
        ...(c.alias ? { alias: c.alias } : {}),
        ...(func ? { func } : {}),
        ...(appendTo ? { appendTo } : {}),
        show: true,
        criteria: [],
      };
    });

  for (const g of model.groupBy) {
    if (!columns.some((c) => c.func === 'group' && c.field === g)) {
      columns.push({ field: g, func: 'group', show: false, criteria: [] });
    }
  }

  const grid: QbeGrid = { columns, rows: 1, totals };

  let whereRows = toRows(where);
  if (whereRows === null) {
    if (where) grid.extraWhere = where;
    whereRows = [];
  }
  let havingRows = toRows(model.having);
  if (havingRows === null) {
    if (model.having) grid.extraHaving = model.having;
    havingRows = [];
  }

  const place = (rows: Rows, having: boolean): boolean => {
    rows.forEach((row, r) => {
      for (const leaf of row) {
        const fields = columns
          .filter((c) => isHavingColumn(c, totals) === having)
          .map((c) => (having ? columnKey(c) : c.field));
        const cell = leafCell(leaf, fields);
        if (!cell) throw new Error('unplaceable');
        const target = columns.find(
          (c) =>
            isHavingColumn(c, totals) === having &&
            squash(having ? columnKey(c) : c.field) === squash(cell.field) &&
            !c.criteria[r]
        );
        if (target) {
          target.criteria[r] = cell.text;
        } else {
          const func: QbeFunc | undefined = !totals ? undefined : having ? 'expr' : 'where';
          const col: QbeColumn = {
            field: cell.field,
            ...(func ? { func } : {}),
            show: false,
            criteria: [],
          };
          col.criteria[r] = cell.text;
          columns.push(col);
        }
      }
    });
    return true;
  };

  // A leaf without a recognizable field: this part stays as a whole “weitere Bedingung” (further condition).
  const snapshot = () => columns.map((c) => ({ ...c, criteria: [...c.criteria] }));
  let before = snapshot();
  try {
    place(whereRows, false);
  } catch {
    columns.splice(0, columns.length, ...before);
    if (where) grid.extraWhere = where;
    whereRows = [];
  }
  before = snapshot();
  try {
    place(havingRows, true);
  } catch {
    columns.splice(0, columns.length, ...before);
    if (model.having) grid.extraHaving = model.having;
    havingRows = [];
  }
  grid.rows = Math.max(1, whereRows.length, havingRows.length);

  // Sort: onto the next matching column to the right of the previous one — otherwise a hidden column.
  let last = -1;
  for (const o of model.orderBy) {
    const key = squash(o.column);
    const idx = columns.findIndex(
      (c, i) =>
        i > last &&
        !c.sort &&
        (squash(columnKey(c)) === key || (c.alias && squash(c.alias) === key))
    );
    if (idx >= 0) {
      const col = columns[idx]!;
      col.sort = o.dir;
      if (col.alias && squash(col.alias) === key && squash(columnKey(col)) !== key) {
        col.sortByAlias = true;
      }
      last = idx;
    } else {
      const func: QbeFunc | undefined = totals ? 'expr' : undefined;
      columns.push({
        field: o.column,
        ...(func ? { func } : {}),
        sort: o.dir,
        show: false,
        criteria: [],
      });
      last = columns.length - 1;
    }
  }

  for (const c of columns) {
    for (let r = 0; r < grid.rows; r++) c.criteria[r] = c.criteria[r] ?? '';
  }
  return grid;
}

// ── Grid → model ─────────────────────────────────────────────────────────────────────────────────

function orOf(rows: SqlCriterion[][]): SqlCriterion | undefined {
  const parts = rows
    .filter((r) => r.length > 0)
    .map((r) => (r.length === 1 ? r[0]! : { op: 'and' as const, items: r }));
  if (parts.length === 0) return undefined;
  return parts.length === 1 ? parts[0] : { op: 'or', items: parts };
}

function andOf(a: SqlCriterion | undefined, b: SqlCriterion | undefined): SqlCriterion | undefined {
  if (!a) return b;
  if (!b) return a;
  return { op: 'and', items: [a, b] };
}

/**
 * Writes the grid back into the model. Tables, joins, DISTINCT, top values and the layout of the
 * diagram come from `base` — they are not in the grid.
 */
export function gridToModel(grid: QbeGrid, base: SqlQueryModel): SqlQueryModel {
  const kind: SqlQueryKind = base.kind ?? 'select';
  if (kind === 'update' || kind === 'delete') return actionGridToModel(grid, base, kind);
  const used = grid.columns.filter((c) => c.field.trim() !== '');
  const isAgg = (c: QbeColumn) => grid.totals && !!c.func && AGGREGATE_FUNCS.has(c.func);

  // Append: what counts is what has a target — column by column parallel to `into.columns`.
  const shown =
    kind === 'insert' ? used.filter((c) => !!c.appendTo?.trim()) : used.filter((c) => c.show);
  const columns: SqlQueryModel['columns'] = shown.map((c) => ({
    expr: c.field,
    ...(c.alias ? { alias: c.alias } : {}),
    ...(isAgg(c) ? { aggregate: c.func as SqlAggregate } : {}),
  }));

  const groupBy = grid.totals
    ? [...new Set(used.filter((c) => c.func === 'group').map((c) => c.field))]
    : [];

  const whereRows: SqlCriterion[][] = [];
  const havingRows: SqlCriterion[][] = [];
  for (let r = 0; r < grid.rows; r++) {
    const w: SqlCriterion[] = [];
    const h: SqlCriterion[] = [];
    for (const c of used) {
      const having = isHavingColumn(c, grid.totals);
      const crit = parseCell(having ? columnKey(c) : c.field, c.criteria[r] ?? '');
      if (crit) (having ? h : w).push(crit);
    }
    whereRows.push(w);
    havingRows.push(h);
  }
  const where = andOf(orOf(whereRows), grid.extraWhere);
  const having = grid.totals ? andOf(orOf(havingRows), grid.extraHaving) : undefined;

  const orderBy = used
    .filter((c) => c.sort)
    .map((c) => ({
      column: c.sortByAlias && c.alias ? c.alias : grid.totals ? columnKey(c) : c.field,
      dir: c.sort as 'asc' | 'desc',
    }));

  const next: SqlQueryModel = { ...base, columns, groupBy, filters: [], orderBy };
  delete next.where;
  delete next.having;
  if (where) next.where = where;
  if (having) next.having = having;
  if (kind === 'insert') {
    next.into = {
      ...(base.into ?? { table: '' }),
      columns: shown.map((c) => c.appendTo!.trim()),
    };
  }
  return next;
}

/** Update/delete: assignments from “Aktualisieren auf” (Update to), conditions from the criteria. */
function actionGridToModel(
  grid: QbeGrid,
  base: SqlQueryModel,
  kind: 'update' | 'delete'
): SqlQueryModel {
  const used = grid.columns.filter((c) => c.field.trim() !== '');
  const target = base.from.alias || base.from.table;
  // Postgres does not understand `SET filme.titel` — the target column stands without a table.
  const bare = (field: string) => {
    const q = parseQualified(field);
    return q && q.ref === target ? q.col : field;
  };
  const rows: SqlCriterion[][] = [];
  for (let r = 0; r < grid.rows; r++) {
    rows.push(
      used
        .map((c) => parseCell(c.field, c.criteria[r] ?? ''))
        .filter((x): x is SqlCriterion => x !== null)
    );
  }
  const where = andOf(orOf(rows), grid.extraWhere);
  const next: SqlQueryModel = {
    ...base,
    kind,
    joins: [],
    columns: [],
    groupBy: [],
    filters: [],
    orderBy: [],
  };
  for (const k of ['where', 'having', 'distinct', 'limit', 'offset', 'into', 'set'] as const) {
    delete next[k];
  }
  if (kind === 'update') {
    next.set = used
      .filter((c) => c.update?.trim())
      .map((c) => ({ column: bare(c.field), value: c.update!.trim() }));
  }
  if (where) next.where = where;
  return next;
}

/**
 * Switch query type (ADR 0220) — as in Access: table and criteria stay, what the new type
 * does not know drops out. Append begins without a target; update/delete work only via one table.
 */
export function switchKind(model: SqlQueryModel, kind: SqlQueryKind): SqlQueryModel {
  const next: SqlQueryModel = { ...model };
  for (const k of ['kind', 'set', 'into'] as const) delete next[k];
  if (kind === 'select') return next;
  next.kind = kind;
  if (kind === 'insert') {
    next.into = { table: '', columns: [] };
    next.columns = [];
    return next;
  }
  for (const k of ['having', 'distinct', 'limit', 'offset'] as const) delete next[k];
  return {
    ...next,
    joins: [],
    columns: [],
    groupBy: [],
    orderBy: [],
    ...(kind === 'update' ? { set: [] } : {}),
  };
}

/** Fields in Access notation: `Netto: preis * menge` (alias first), otherwise just the expression. */
export function fieldLabel(c: Pick<QbeColumn, 'field' | 'alias'>): string {
  return c.alias ? `${c.alias}: ${c.field}` : c.field;
}

/** `Netto: preis * menge` → alias + expression; `a::text` (Postgres cast) is not an alias. */
export function parseFieldLabel(text: string): { field: string; alias?: string } {
  const m = /^\s*([\p{L}_][\p{L}\p{N}_ ]*?)\s*:(?!:)\s*(.+)$/su.exec(text);
  if (m && m[2]?.trim()) return { field: m[2].trim(), alias: (m[1] ?? '').trim() };
  return { field: text.trim() };
}

/**
 * Switches the functions row (Σ). On: shown columns become grouping, hidden
 * criteria columns “Bedingung” (Condition) — as in Access. Off: functions drop out; sum & co.
 * become again the bare field (their criteria thereby move to `WHERE`).
 */
export function setTotals(grid: QbeGrid, on: boolean): QbeGrid {
  if (on === grid.totals) return grid;
  const columns = grid.columns.map((c) => {
    const next: QbeColumn = { ...c, criteria: [...c.criteria] };
    delete next.func;
    if (on) next.func = c.show ? 'group' : c.criteria.some(Boolean) ? 'where' : 'group';
    return next;
  });
  const out: QbeGrid = { ...grid, columns, totals: on };
  if (!on) delete out.extraHaving;
  return out;
}
