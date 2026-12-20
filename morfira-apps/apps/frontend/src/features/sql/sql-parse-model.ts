import type {
  SqlAggregate,
  SqlCondition,
  SqlCriterion,
  SqlFilterOp,
  SqlJoinType,
  SqlQueryModel,
} from '@morfira/zod-schemas';
import { builderDialect, parserDatabase, type SqlDialectId } from './dialect.js';

/**
 * SQL text → graphical query model (ADR 0206) — the counterpart to `buildSql`.
 *
 * **The text is the truth, the graphic a view of it:** on switching to the draft the current text
 * is read. If the mapping succeeds, the graphic shows exactly this query; if it does not,
 * the function returns the **obstacles** (UNION, WITH, subquery in FROM …), and the graphic stays
 * locked — what cannot be represented is never falsified.
 *
 * Pure and tested: the parser (`node-sql-parser`, dialect-specific build) is passed in, so that
 * the function stays checkable without a network and without dynamic loading. The invariant that the
 * corpus test holds: `parse(build(parse(sql)))` ≡ `parse(sql)` up to presentation (spike V1).
 *
 * Expressions that the model does not carry in structured form (functions, arithmetic expressions,
 * `CASE`, a subquery in `IN`) it takes over as a **free expression** — verbatim from the text where
 * the syntax tree brings a position, otherwise rewritten from the tree.
 */

/** What the graphic cannot represent about a text — key for the i18n (`sql.obstacle.*`). */
export type SqlObstacle =
  | 'syntax'
  | 'multiple-statements'
  | 'not-select'
  | 'union'
  | 'with'
  | 'subquery-from'
  | 'window'
  | 'distinct-on'
  | 'using-join'
  | 'join-condition'
  | 'limit-expression'
  | 'into'
  | 'expression'
  // Action queries (ADR 0220): what the grid does not carry.
  | 'returning'
  | 'dml-join'
  | 'dml-alias'
  | 'on-conflict'
  | 'insert-columns'
  | 'insert-rows';

export type ParseOutcome =
  | { kind: 'model'; model: SqlQueryModel }
  | { kind: 'blocked'; obstacles: SqlObstacle[] };

/** The parts of `node-sql-parser` that are needed here — the dialect-specific build. */
export interface SqlAstParser {
  astify(
    sql: string,
    opt: { database: string; parseOptions?: { includeLocations?: boolean } }
  ): unknown;
  sqlify(ast: unknown, opt: { database: string }): string;
}

type Node = Record<string, unknown>;

class Blocked extends Error {
  constructor(readonly obstacle: SqlObstacle) {
    super(obstacle);
  }
}

const TOKEN = /\$\{[^}]+\}/g;
const PLACEHOLDER = /__tok_(\d+)__/g;
const SIMPLE_IDENT = /^[A-Za-z_][A-Za-z0-9_$]*$/;
const NUMERIC = /^-?\d+(\.\d+)?$/;
const AGGREGATES: Record<string, SqlAggregate> = {
  COUNT: 'count',
  SUM: 'sum',
  AVG: 'avg',
  MIN: 'min',
  MAX: 'max',
};
const COMPARE: Record<string, SqlFilterOp> = {
  '=': '=',
  '!=': '!=',
  '<>': '!=',
  '<': '<',
  '<=': '<=',
  '>': '>',
  '>=': '>=',
  LIKE: 'like',
  ILIKE: 'ilike',
  'NOT LIKE': 'not like',
};

function asNode(x: unknown): Node | null {
  return x !== null && typeof x === 'object' && !Array.isArray(x) ? (x as Node) : null;
}

function asNodes(x: unknown): Node[] {
  return Array.isArray(x) ? x.map(asNode).filter((n): n is Node => n !== null) : [];
}

/** An identifier from the syntax tree: text or `{ type, value }` (quoted). */
function identValue(x: unknown): { value: string; quoted: boolean } | null {
  if (typeof x === 'string') return { value: x, quoted: false };
  const n = asNode(x);
  if (!n) return null;
  if (typeof n['value'] === 'string') {
    const type = n['type'];
    return {
      value: n['value'],
      quoted: type === 'double_quote_string' || type === 'backticks_quote_string',
    };
  }
  // Columns carry their name under `{ expr: { type, value } }`.
  if (n['expr'] !== undefined) return identValue(n['expr']);
  return null;
}

interface Ctx {
  /** The text with `__tok_n__` instead of `${…}` — basis of the position data. */
  text: string;
  tokens: string[];
  dialect: SqlDialectId | undefined;
  parser: SqlAstParser;
  database: string;
}

function restore(text: string, ctx: Ctx): string {
  return text.replace(PLACEHOLDER, (_, i: string) => ctx.tokens[Number(i)] ?? '');
}

/** Write an identifier so that it means the same: quoted if it was or has to be. */
function identSql(id: { value: string; quoted: boolean }, ctx: Ctx): string {
  if (id.value === '*') return '*';
  if (/^__tok_\d+__$/.test(id.value)) return restore(id.value, ctx);
  if (!id.quoted && SIMPLE_IDENT.test(id.value)) return id.value;
  return builderDialect(ctx.dialect).quote(id.value);
}

function literalSql(n: Node): string | null {
  const type = n['type'];
  if (type === 'number') return String(n['value']);
  if (type === 'single_quote_string' || type === 'string') {
    return `'${String(n['value']).replaceAll("'", "''")}'`;
  }
  if (type === 'bool') return n['value'] ? 'TRUE' : 'FALSE';
  if (type === 'null') return 'NULL';
  return null;
}

/** Text of an expression — verbatim from the source where a position exists, otherwise rewritten. */
function exprSql(x: unknown, ctx: Ctx): string {
  const n = asNode(x);
  if (!n) throw new Blocked('expression');
  const loc = asNode(n['loc']);
  const start = asNode(loc?.['start'])?.['offset'];
  const end = asNode(loc?.['end'])?.['offset'];
  if (typeof start === 'number' && typeof end === 'number' && end > start) {
    return restore(ctx.text.slice(start, end), ctx).trim();
  }
  const type = n['type'];
  if (type === 'column_ref') {
    const col = identValue(n['column']);
    if (!col) throw new Blocked('expression');
    const table = identValue(n['table']);
    return table ? `${identSql(table, ctx)}.${identSql(col, ctx)}` : identSql(col, ctx);
  }
  if (type === 'star') return '*';
  const lit = literalSql(n);
  if (lit !== null) return restore(lit, ctx);
  if (type === 'aggr_func') {
    const args = asNode(n['args']);
    const distinct = args?.['distinct'] ? 'DISTINCT ' : '';
    return `${String(n['name'])}(${distinct}${exprSql(args?.['expr'], ctx)})`;
  }
  if (type === 'binary_expr') {
    const inner = `${exprSql(n['left'], ctx)} ${String(n['operator'])} ${exprSql(n['right'], ctx)}`;
    return n['parentheses'] ? `(${inner})` : inner;
  }
  if (type === 'expr_list') {
    return `(${asNodes(n['value'])
      .map((v) => exprSql(v, ctx))
      .join(', ')})`;
  }
  // Everything else (functions, CASE, casts …) the parser writes itself — as a column of a
  // helper SELECT whose head is cut off afterwards.
  try {
    const sql = ctx.parser.sqlify(
      { type: 'select', columns: [{ type: 'expr', expr: n, as: null }] },
      { database: ctx.database }
    );
    return restore(sql.replace(/^\s*SELECT\s+/i, ''), ctx);
  } catch {
    throw new Blocked('expression');
  }
}

/** Window functions sit as `over` somewhere in the tree. */
function hasWindow(x: unknown): boolean {
  if (Array.isArray(x)) return x.some(hasWindow);
  const n = asNode(x);
  if (!n) return false;
  if (n['over'] !== null && n['over'] !== undefined) return true;
  return Object.entries(n).some(([k, v]) => k !== 'loc' && hasWindow(v));
}

/** A literal as the value of a condition — `null` if it does not belong there losslessly. */
function plainValue(x: unknown, ctx: Ctx): string | null {
  const n = asNode(x);
  if (!n) return null;
  if (n['type'] === 'number') return String(n['value']);
  if (n['type'] === 'single_quote_string' || n['type'] === 'string') {
    const v = restore(String(n['value']), ctx);
    // A text that looks like a number would come back as a number (`formatValue`) — then leave it
    // free.
    if (NUMERIC.test(v.trim()) || v.trim() !== v) return null;
    return v;
  }
  return null;
}

function rawCriterion(n: Node, ctx: Ctx): SqlCriterion {
  return { expr: exprSql(n, ctx) };
}

function criterionOf(x: unknown, ctx: Ctx): SqlCriterion {
  const n = asNode(x);
  if (!n) throw new Blocked('expression');
  const type = n['type'];
  const op = typeof n['operator'] === 'string' ? n['operator'].toUpperCase() : '';

  if (type === 'binary_expr' && (op === 'AND' || op === 'OR')) {
    const group = op === 'AND' ? 'and' : 'or';
    const items: SqlCriterion[] = [];
    for (const side of [n['left'], n['right']]) {
      const child = criterionOf(side, ctx);
      const sideNode = asNode(side);
      // Merge the same connective without its own parentheses flat: `a AND b AND c`.
      if ('items' in child && child.op === group && !sideNode?.['parentheses']) {
        items.push(...child.items);
      } else {
        items.push(child);
      }
    }
    return { op: group, items };
  }

  // NOT comes as a unary expression or — with parentheses — as a “function” NOT(…).
  if (type === 'unary_expr' && op === 'NOT') {
    return { op: 'not', items: [criterionOf(n['expr'], ctx)] };
  }
  if (type === 'function') {
    const names = asNodes(asNode(n['name'])?.['name']);
    const args = asNodes(asNode(n['args'])?.['value']);
    if (
      names.length === 1 &&
      String(names[0]?.['value']).toUpperCase() === 'NOT' &&
      args.length === 1
    ) {
      return { op: 'not', items: [criterionOf(args[0], ctx)] };
    }
    return rawCriterion(n, ctx);
  }

  if (type !== 'binary_expr') return rawCriterion(n, ctx);
  const left = asNode(n['left']);
  if (!left || left['type'] !== 'column_ref') return rawCriterion(n, ctx);
  const column = exprSql(left, ctx);
  const right = asNode(n['right']);

  if ((op === 'IS' || op === 'IS NOT') && right?.['type'] === 'null') {
    return { column, op: op === 'IS' ? 'is null' : 'is not null' };
  }
  const compare = COMPARE[op];
  if (compare) {
    const value = plainValue(right, ctx);
    return value === null ? rawCriterion(n, ctx) : { column, op: compare, value };
  }
  if ((op === 'IN' || op === 'NOT IN') && right?.['type'] === 'expr_list') {
    const values = asNodes(right['value']).map((v) => plainValue(v, ctx));
    if (values.length === 0 || values.some((v) => v === null || v.includes(','))) {
      return rawCriterion(n, ctx);
    }
    return { column, op: op === 'IN' ? 'in' : 'not in', value: values.join(', ') };
  }
  if (op === 'BETWEEN' && right?.['type'] === 'expr_list') {
    const [lo, hi] = asNodes(right['value']).map((v) => plainValue(v, ctx));
    if (lo == null || hi == null) return rawCriterion(n, ctx);
    const cond: SqlCondition = { column, op: 'between', value: lo, value2: hi };
    return cond;
  }
  return rawCriterion(n, ctx);
}

/**
 * Was a name quoted in Postgres? The syntax tree does not say so for tables and aliases; the
 * text does. Only there does it count — Postgres folds unquoted names to lowercase, MySQL and T-SQL
 * do not.
 */
function pgQuoted(raw: string, ctx: Ctx): boolean {
  return parserDatabase(ctx.dialect) === 'PostgresQL' && ctx.text.includes(`"${raw}"`);
}

/** Table name/alias as it is meant (`buildSql` always quotes it). */
function tableName(raw: string, ctx: Ctx): string {
  if (parserDatabase(ctx.dialect) !== 'PostgresQL' || raw === raw.toLowerCase()) return raw;
  return pgQuoted(raw, ctx) ? raw : raw.toLowerCase();
}

/** Column alias as it is meant (`buildSql` writes it verbatim after `AS`). */
function aliasSql(raw: string, quoted: boolean, ctx: Ctx): string {
  if (quoted || !SIMPLE_IDENT.test(raw) || (raw !== raw.toLowerCase() && pgQuoted(raw, ctx))) {
    return builderDialect(ctx.dialect).quote(raw);
  }
  return raw;
}

function joinType(raw: unknown): SqlJoinType {
  const j = typeof raw === 'string' ? raw.toUpperCase() : '';
  if (j.startsWith('LEFT')) return 'left';
  if (j.startsWith('RIGHT')) return 'right';
  if (j.startsWith('FULL')) return 'full';
  if (j.startsWith('CROSS')) return 'cross';
  if (j === '' || j === 'INNER JOIN' || j === 'JOIN') return j === '' ? 'cross' : 'inner';
  throw new Blocked('join-condition');
}

/** `ON a = b AND c = d` → pairs; the model cannot carry anything else. */
function joinPairs(x: unknown, ctx: Ctx): { left: string; right: string }[] {
  const n = asNode(x);
  if (!n || n['type'] !== 'binary_expr') throw new Blocked('join-condition');
  const op = String(n['operator']).toUpperCase();
  if (op === 'AND') return [...joinPairs(n['left'], ctx), ...joinPairs(n['right'], ctx)];
  if (op !== '=') throw new Blocked('join-condition');
  return [{ left: exprSql(n['left'], ctx), right: exprSql(n['right'], ctx) }];
}

function numberOf(x: unknown): number {
  const n = asNode(x);
  if (n?.['type'] !== 'number' || typeof n['value'] !== 'number') {
    throw new Blocked('limit-expression');
  }
  return n['value'];
}

/** LIMIT/OFFSET in the three notations: `LIMIT n [OFFSET m]`, `LIMIT m, n`, T-SQL `OFFSET … FETCH`. */
function limitOf(ast: Node): { limit?: number; offset?: number } {
  const out: { limit?: number; offset?: number } = {};
  const top = asNode(ast['top']);
  if (top && top['value'] !== undefined && top['value'] !== null) {
    if (top['percent']) throw new Blocked('limit-expression');
    out.limit = numberOf({ type: 'number', value: top['value'] });
  }
  const limit = asNode(ast['limit']);
  if (!limit) return out;
  const offsetNode = asNode(limit['offset']);
  if (offsetNode) {
    out.offset = numberOf(offsetNode['value']);
    const fetch = asNode(limit['fetch']);
    if (fetch) out.limit = numberOf(fetch['value']);
    return out;
  }
  const values = Array.isArray(limit['value']) ? limit['value'] : [];
  if (values.length === 0) return out;
  const sep = limit['seperator'];
  if (sep === ',') {
    out.offset = numberOf(values[0]);
    out.limit = numberOf(values[1]);
  } else if (sep === 'offset') {
    if (values.length === 1) out.offset = numberOf(values[0]);
    else {
      out.limit = numberOf(values[0]);
      out.offset = numberOf(values[1]);
    }
  } else {
    out.limit = numberOf(values[0]);
  }
  if (out.limit === 0) delete out.limit;
  if (out.offset === 0) delete out.offset;
  return out;
}

function modelOf(ast: Node, ctx: Ctx): SqlQueryModel {
  if (ast['type'] !== 'select') throw new Blocked('not-select');
  if (ast['_next'] || ast['set_op']) throw new Blocked('union');
  if (ast['with']) throw new Blocked('with');
  const into = asNode(ast['into']);
  if (into && (into['expr'] || into['type'])) throw new Blocked('into');
  if (hasWindow(ast)) throw new Blocked('window');

  const distinctRaw = ast['distinct'];
  const distinctNode = asNode(distinctRaw);
  const distinctType = typeof distinctRaw === 'string' ? distinctRaw : distinctNode?.['type'];
  if (distinctType && distinctType !== 'DISTINCT') throw new Blocked('distinct-on');

  const fromItems = asNodes(ast['from']);
  const first = fromItems[0];
  if (!first || typeof first['table'] !== 'string') throw new Blocked('subquery-from');

  const tableRef = (item: Node) => {
    if (item['expr'] || typeof item['table'] !== 'string') throw new Blocked('subquery-from');
    const schema = typeof item['db'] === 'string' && item['db'] ? item['db'] : undefined;
    const alias = identValue(item['as']);
    return {
      table: tableName(item['table'], ctx),
      ...(schema ? { schema } : {}),
      ...(alias ? { alias: tableName(alias.value, ctx) } : {}),
    };
  };

  // The Postgres build reads `a CROSS JOIN b` as alias “CROSS” + `JOIN b` without ON. Exactly this
  // form is translated back; an INNER JOIN without a condition otherwise remains an obstacle.
  const crossFix = (i: number): boolean => {
    const prev = fromItems[i - 1];
    const item = fromItems[i];
    const prevAlias = identValue(prev?.['as'])?.value;
    if (!prev || !item || item['on'] || prevAlias?.toUpperCase() !== 'CROSS') return false;
    delete prev['as'];
    return true;
  };
  const crossAt = fromItems.map((_, i) => i > 0 && crossFix(i));

  const joins: SqlQueryModel['joins'] = fromItems.slice(1).map((item, k) => {
    if (item['using']) throw new Blocked('using-join');
    const type = crossAt[k + 1] ? 'cross' : joinType(item['join']);
    const on = type === 'cross' ? [] : joinPairs(item['on'], ctx);
    return { type, ...tableRef(item), on };
  });

  const columns: SqlQueryModel['columns'] = [];
  const cols = Array.isArray(ast['columns']) ? asNodes(ast['columns']) : [];
  const onlyStar =
    cols.length === 1 &&
    asNode(cols[0]?.['expr'])?.['type'] === 'column_ref' &&
    identValue(asNode(cols[0]?.['expr'])?.['column'])?.value === '*' &&
    !asNode(cols[0]?.['expr'])?.['table'];
  if (!onlyStar && ast['columns'] !== '*') {
    for (const c of cols) {
      const expr = asNode(c['expr']);
      if (!expr) throw new Blocked('expression');
      const asId = identValue(c['as']);
      const alias = asId ? aliasSql(asId.value, asId.quoted, ctx) : undefined;
      const agg =
        typeof expr['name'] === 'string' ? AGGREGATES[expr['name'].toUpperCase()] : undefined;
      const args = asNode(expr['args']);
      if (expr['type'] === 'aggr_func' && agg && !args?.['distinct'] && !args?.['orderby']) {
        columns.push({
          expr: exprSql(args?.['expr'], ctx),
          aggregate: agg,
          ...(alias ? { alias } : {}),
        });
      } else {
        columns.push({ expr: exprSql(expr, ctx), ...(alias ? { alias } : {}) });
      }
    }
  }

  const groupRaw = ast['groupby'];
  const groupCols = Array.isArray(groupRaw) ? groupRaw : asNode(groupRaw)?.['columns'];
  const groupBy = asNodes(groupCols).map((g) => exprSql(g, ctx));

  const orderBy = asNodes(ast['orderby']).map((o) => ({
    column: exprSql(o['expr'], ctx),
    dir: String(o['type'] ?? 'ASC').toUpperCase() === 'DESC' ? ('desc' as const) : ('asc' as const),
  }));

  const where = ast['where'] ? criterionOf(ast['where'], ctx) : undefined;
  const having = ast['having'] ? criterionOf(ast['having'], ctx) : undefined;
  const { limit, offset } = limitOf(ast);

  return {
    from: tableRef(first),
    joins,
    columns,
    ...(distinctType === 'DISTINCT' ? { distinct: true } : {}),
    filters: [],
    ...(where ? { where } : {}),
    groupBy,
    ...(having ? { having } : {}),
    orderBy,
    ...(limit !== undefined ? { limit } : {}),
    ...(offset !== undefined ? { offset } : {}),
  };
}

/** The one target table of an action query — without alias (the grid carries none), without join. */
function targetOf(x: unknown, ctx: Ctx): { table: string; schema?: string } {
  const items = asNodes(x);
  const item = items[0];
  if (items.length !== 1 || !item || typeof item['table'] !== 'string')
    throw new Blocked('dml-join');
  if (identValue(item['as'])) throw new Blocked('dml-alias');
  const schema = typeof item['db'] === 'string' && item['db'] ? item['db'] : undefined;
  return { table: tableName(item['table'], ctx), ...(schema ? { schema } : {}) };
}

const EMPTY_PARTS = { joins: [], columns: [], filters: [], groupBy: [], orderBy: [] };

/**
 * `UPDATE … SET … WHERE`, `DELETE FROM … WHERE`, `INSERT INTO … (…) SELECT …|VALUES (…)` → Modell v3
 * (ADR 0220). What cannot be represented — CTE, `RETURNING`, join/`FROM`/`USING`, alias,
 * `ON CONFLICT`, several `VALUES` rows, `INSERT` without a column list — locks the graphic as with
 * the selection.
 */
function actionModelOf(ast: Node, ctx: Ctx): SqlQueryModel {
  if (ast['with']) throw new Blocked('with');
  if (ast['returning']) throw new Blocked('returning');
  const type = ast['type'];
  if (type === 'update') {
    if (asNodes(ast['from']).length > 0) throw new Blocked('dml-join');
    const from = targetOf(ast['table'], ctx);
    const set = asNodes(ast['set']).map((x) => {
      const col = identValue(x['column']);
      if (!col || x['table']) throw new Blocked('dml-join');
      return { column: identSql(col, ctx), value: exprSql(x['value'], ctx) };
    });
    const where = ast['where'] ? criterionOf(ast['where'], ctx) : undefined;
    return { kind: 'update', from, ...EMPTY_PARTS, set, ...(where ? { where } : {}) };
  }
  if (type === 'delete') {
    const from = targetOf(ast['table'], ctx);
    // Postgres/T-SQL repeat the table under `from`; a second table is a join.
    const extra = asNodes(ast['from']).filter(
      (f) => tableName(String(f['table']), ctx) !== from.table || identValue(f['as'])
    );
    if (extra.length > 0 || ast['using']) throw new Blocked('dml-join');
    const where = ast['where'] ? criterionOf(ast['where'], ctx) : undefined;
    return { kind: 'delete', from, ...EMPTY_PARTS, ...(where ? { where } : {}) };
  }
  if (type === 'insert') {
    if (ast['conflict'] || ast['on_duplicate_update']) throw new Blocked('on-conflict');
    const target = targetOf(ast['table'], ctx);
    const rawCols = Array.isArray(ast['columns']) ? ast['columns'] : [];
    if (rawCols.length === 0) throw new Blocked('insert-columns');
    const columns = rawCols.map((c) => {
      const id = identValue(c);
      if (!id) throw new Blocked('insert-columns');
      return identSql(id, ctx);
    });
    const values = asNode(ast['values']);
    if (values?.['type'] === 'values') {
      const rows = asNodes(values['values']);
      if (rows.length !== 1) throw new Blocked('insert-rows');
      const exprs = asNodes(rows[0]?.['value']).map((v) => ({ expr: exprSql(v, ctx) }));
      if (exprs.length !== columns.length) throw new Blocked('insert-columns');
      return {
        kind: 'insert',
        from: target,
        ...EMPTY_PARTS,
        columns: exprs,
        into: { ...target, columns, values: true },
      };
    }
    if (values?.['type'] !== 'select') throw new Blocked('insert-columns');
    const source = modelOf(values, ctx);
    if (source.columns.length !== columns.length) throw new Blocked('insert-columns');
    return { ...source, kind: 'insert', into: { ...target, columns } };
  }
  throw new Blocked('not-select');
}

/** Why a text with an action query cannot be read — the parser does not know every form. */
function actionSyntaxObstacle(text: string): SqlObstacle {
  if (/^\s*with\b/i.test(text)) return 'with';
  if (/\breturning\b/i.test(text)) return 'returning';
  if (/^\s*(delete\b[\s\S]*\busing\b|update\b[\s\S]*\bfrom\b)/i.test(text)) return 'dml-join';
  return 'syntax';
}

/** Take over the diagram positions of the tables that already existed (same reference). */
function keepLayout(model: SqlQueryModel, previous?: SqlQueryModel): SqlQueryModel {
  const old = previous?.layout;
  if (!old) return model;
  const refs = [model.from, ...model.joins].map((t) => t.alias || t.table);
  const layout = Object.fromEntries(
    refs.filter((r) => old[r] !== undefined).map((r) => [r, old[r] as { x: number; y: number }])
  );
  return Object.keys(layout).length > 0 ? { ...model, layout } : model;
}

/**
 * Reads `sql` in dialect `dialect` as a query model. `previous` supplies the diagram positions.
 * With `actions` (only in the `write` step, ADR 0220) also action queries, otherwise they are
 * `not-select`.
 * Never throws: what does not fit comes back as an obstacle.
 */
export function sqlToModel(
  sql: string,
  dialect: SqlDialectId | undefined,
  parser: SqlAstParser,
  previous?: SqlQueryModel,
  opts: { actions?: boolean } = {}
): ParseOutcome {
  const tokens: string[] = [];
  const text = sql.replace(TOKEN, (m) => {
    tokens.push(m);
    return `__tok_${tokens.length - 1}__`;
  });
  const database = parserDatabase(dialect);
  const ctx: Ctx = { text, tokens, dialect, parser, database };
  let ast: unknown;
  try {
    ast = parser.astify(text.replace(/;\s*$/, ''), {
      database,
      parseOptions: { includeLocations: true },
    });
  } catch {
    return {
      kind: 'blocked',
      obstacles: [opts.actions ? actionSyntaxObstacle(text) : 'syntax'],
    };
  }
  if (Array.isArray(ast)) {
    if (ast.length !== 1) return { kind: 'blocked', obstacles: ['multiple-statements'] };
    ast = ast[0];
  }
  const node = asNode(ast);
  if (!node) return { kind: 'blocked', obstacles: ['syntax'] };
  try {
    const isAction = ['update', 'insert', 'delete'].includes(String(node['type']));
    const model = opts.actions && isAction ? actionModelOf(node, ctx) : modelOf(node, ctx);
    return { kind: 'model', model: keepLayout(model, previous) };
  } catch (err) {
    if (err instanceof Blocked) return { kind: 'blocked', obstacles: [err.obstacle] };
    return { kind: 'blocked', obstacles: ['expression'] };
  }
}
