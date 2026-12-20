import type { SqlQueryModel } from '@morfira/zod-schemas';
import type { SchemaForeignKey } from './use-schema.js';

type SqlJoin = SqlQueryModel['joins'][number];
type SqlTableRef = SqlQueryModel['from'];
type JoinCond = SqlJoin['on'][number];

/** DnD payload MIME for dragging a schema table onto the SQL canvas (palette or schema tree). */
export const DND_SQL_TABLE_MIME = 'application/morfira-sql-table';

/** A table dragged onto the canvas — carries the optional schema so cross-schema sources qualify. */
export interface SqlTableDnd {
  table: string;
  schema?: string;
}

export function encodeTableDnd(d: SqlTableDnd): string {
  return JSON.stringify(d);
}

export function decodeTableDnd(raw: string): SqlTableDnd | null {
  try {
    const o = JSON.parse(raw) as Partial<SqlTableDnd>;
    if (typeof o?.table !== 'string' || !o.table) return null;
    return { table: o.table, ...(o.schema ? { schema: o.schema } : {}) };
  } catch {
    return null;
  }
}

/**
 * Pure, unit-tested model helpers for the visual SQL canvas (MS-Access-style diagram pane).
 *
 * The canvas operates **only** on the `SqlQueryModel` (single source of truth): tables come from
 * `from` + `joins`, join lines from each join's `on` conditions, selected columns from `columns`,
 * and box positions from the optional, presentation-only `layout`. `buildSql` ignores `layout`, so
 * none of this changes the generated SQL — the canvas is just a second editing surface alongside the
 * form grid. Keeping the mutations here (rather than inline in the React component) makes the
 * non-trivial cases — add/remove table, draw/remove a join, toggle a column — testable in isolation.
 */

export interface CanvasTable {
  /** Qualifier used to address this table's columns (alias wins over table name). */
  ref: string;
  table: string;
  alias?: string;
  /** Optional DB schema (cross-schema sources); only qualifies the FROM/JOIN clause. */
  schema?: string;
  kind: 'from' | 'join';
  /** Index into `model.joins` when `kind === 'join'`. */
  joinIndex?: number;
}

export interface CanvasJoinEdge {
  joinIndex: number;
  condIndex: number;
  sourceRef: string;
  sourceCol: string;
  targetRef: string;
  targetCol: string;
}

/** Qualifier used to address a table's columns — the alias if present, else the table name. */
export function tableRefKey(table: string, alias?: string): string {
  return alias && alias.trim() ? alias : table;
}

/** Splits a qualified column expression `ref.col` into its parts; `null` when it is not qualified. */
export function parseQualified(expr: string): { ref: string; col: string } | null {
  const dot = expr.indexOf('.');
  if (dot <= 0 || dot === expr.length - 1) return null;
  return { ref: expr.slice(0, dot), col: expr.slice(dot + 1) };
}

/** All tables currently in the model (FROM first, then JOINs in declaration order). */
export function modelTables(model: SqlQueryModel): CanvasTable[] {
  const out: CanvasTable[] = [];
  if (model.from.table) {
    out.push({
      ref: tableRefKey(model.from.table, model.from.alias),
      table: model.from.table,
      ...(model.from.alias ? { alias: model.from.alias } : {}),
      ...(model.from.schema ? { schema: model.from.schema } : {}),
      kind: 'from',
    });
  }
  model.joins.forEach((j, i) => {
    out.push({
      ref: tableRefKey(j.table, j.alias),
      table: j.table,
      ...(j.alias ? { alias: j.alias } : {}),
      ...(j.schema ? { schema: j.schema } : {}),
      kind: 'join',
      joinIndex: i,
    });
  });
  return out;
}

/** First free `<base><n>` alias not already used as a ref — disambiguates same-named cross-schema tables. */
function uniqueAlias(base: string, existing: Set<string>): string {
  let n = 2;
  while (existing.has(`${base}${n}`)) n += 1;
  return `${base}${n}`;
}

/**
 * Adds a table to the model — as FROM when none is set yet, otherwise as a new (unconnected) JOIN.
 * With a `schema`, the table is qualified in the generated SQL; if its dot-free ref (`table`) would
 * collide with a table already on the canvas (same name, different schema), it gets a unique alias so
 * the column/join qualifier stays unambiguous.
 */
export function addTableToModel(
  model: SqlQueryModel,
  table: string,
  schema?: string
): SqlQueryModel {
  const existingRefs = new Set(modelTables(model).map((t) => t.ref));
  const alias = existingRefs.has(table) ? uniqueAlias(table, existingRefs) : undefined;
  const ref: SqlTableRef = {
    table,
    ...(schema ? { schema } : {}),
    ...(alias ? { alias } : {}),
  };
  if (!model.from.table) {
    return { ...model, from: ref };
  }
  const join: SqlJoin = { type: 'inner', ...ref, on: [{ left: '', right: '' }] };
  return { ...model, joins: [...model.joins, join] };
}

/** True when a canvas table matches a foreign key's (schema, table) — schema compared only if known. */
function fkMatches(fkSchema: string, fkTable: string, t: CanvasTable): boolean {
  return fkTable === t.table && (t.schema ? fkSchema === t.schema : true);
}

/**
 * Foreign-key join conditions linking two canvas tables in either direction, as `ref.col = ref.col`.
 * The join table (`b`) is kept on the right, matching the convention used by `addJoinCondition`.
 */
function fkConditions(a: CanvasTable, b: CanvasTable, fks: SchemaForeignKey[]): JoinCond[] {
  const out: JoinCond[] = [];
  for (const fk of fks) {
    if (fkMatches(fk.schema, fk.table, a) && fkMatches(fk.refSchema, fk.refTable, b)) {
      // a.column REFERENCES b.refColumn
      out.push({ left: `${a.ref}.${fk.column}`, right: `${b.ref}.${fk.refColumn}` });
    } else if (fkMatches(fk.schema, fk.table, b) && fkMatches(fk.refSchema, fk.refTable, a)) {
      // b.column REFERENCES a.refColumn — keep the join table (b) on the right
      out.push({ left: `${a.ref}.${fk.refColumn}`, right: `${b.ref}.${fk.column}` });
    }
  }
  return out;
}

/**
 * Auto-fills the ON of a freshly added JOIN (by `ref`) from a foreign key linking it to a table
 * already on the canvas — the "drag two related tables → JOIN appears" comfort. Only an untouched
 * placeholder join is filled; without a matching FK the model is returned unchanged so the user still
 * draws the join by hand. Pure + unit-tested (the relation knowledge comes from the introspected FKs).
 */
export function autoJoinFromForeignKeys(
  model: SqlQueryModel,
  ref: string,
  foreignKeys: SchemaForeignKey[]
): SqlQueryModel {
  if (foreignKeys.length === 0) return model;
  const tables = modelTables(model);
  const added = tables.find((t) => t.ref === ref);
  if (!added || added.kind !== 'join' || added.joinIndex === undefined) return model;
  const join = model.joins[added.joinIndex];
  if (!join) return model;
  const placeholderOnly = join.on.length === 1 && !join.on[0]?.left && !join.on[0]?.right;
  if (!placeholderOnly) return model;

  for (const other of tables) {
    if (other.ref === ref) continue;
    const conds = fkConditions(other, added, foreignKeys);
    if (conds.length > 0) {
      const joins = model.joins.map((j, i) => (i === added.joinIndex ? { ...j, on: conds } : j));
      return { ...model, joins };
    }
  }
  return model;
}

/** Removes a table (by ref) from the canvas — clears FROM or drops the JOIN — plus its layout entry. */
export function removeTableFromModel(model: SqlQueryModel, ref: string): SqlQueryModel {
  const tables = modelTables(model);
  const target = tables.find((t) => t.ref === ref);
  const layout = stripLayout(model.layout, ref);
  if (!target) return { ...model, ...(layout ? { layout } : { layout: undefined }) };

  const base = layout ? { ...model, layout } : omitLayout(model);
  if (target.kind === 'from') {
    return { ...base, from: { table: '' } };
  }
  return { ...base, joins: model.joins.filter((_, i) => i !== target.joinIndex) };
}

/** Toggles a column into / out of the SELECT list (matched by the exact `ref.col` expression). */
export function toggleColumn(model: SqlQueryModel, ref: string, col: string): SqlQueryModel {
  const expr = `${ref}.${col}`;
  const exists = model.columns.some((c) => c.expr === expr && !c.aggregate);
  if (exists) {
    return { ...model, columns: model.columns.filter((c) => !(c.expr === expr && !c.aggregate)) };
  }
  return { ...model, columns: [...model.columns, { expr }] };
}

/** Column refs (`ref.col`) currently selected for a given table ref — drives the node checkboxes. */
export function selectedColumns(model: SqlQueryModel, ref: string): Set<string> {
  const out = new Set<string>();
  const prefix = `${ref}.`;
  for (const c of model.columns) {
    if (!c.aggregate && c.expr.startsWith(prefix)) out.add(c.expr.slice(prefix.length));
  }
  return out;
}

/**
 * Records a join condition drawn from one column handle to another. The condition is attached to the
 * JOIN entry of whichever endpoint is a joined table (preferring the drop target); the FROM column
 * becomes `left`, the joined column `right`. An empty placeholder condition is filled before appending.
 */
export function addJoinCondition(
  model: SqlQueryModel,
  sourceRef: string,
  sourceCol: string,
  targetRef: string,
  targetCol: string
): SqlQueryModel {
  if (sourceRef === targetRef) return model;
  const tables = modelTables(model);
  const src = tables.find((t) => t.ref === sourceRef);
  const tgt = tables.find((t) => t.ref === targetRef);
  if (!src || !tgt) return model;

  // The condition lives on a JOIN entry — prefer the drop target, fall back to the source.
  const joinSide = tgt.kind === 'join' ? tgt : src.kind === 'join' ? src : null;
  if (!joinSide || joinSide.joinIndex === undefined) return model;

  const otherRef = joinSide.ref === sourceRef ? targetRef : sourceRef;
  const otherCol = joinSide.ref === sourceRef ? targetCol : sourceCol;
  const joinCol = joinSide.ref === sourceRef ? sourceCol : targetCol;
  const cond = { left: `${otherRef}.${otherCol}`, right: `${joinSide.ref}.${joinCol}` };

  const joins = model.joins.map((j, i) => {
    if (i !== joinSide.joinIndex) return j;
    const placeholder = j.on.findIndex((c) => !c.left && !c.right);
    const on =
      placeholder >= 0 ? j.on.map((c, x) => (x === placeholder ? cond : c)) : [...j.on, cond];
    return { ...j, on };
  });
  return { ...model, joins };
}

/** Join conditions that can be drawn as lines (both endpoints qualified) — for rendering RF edges. */
export function joinEdges(model: SqlQueryModel): CanvasJoinEdge[] {
  const out: CanvasJoinEdge[] = [];
  model.joins.forEach((j, joinIndex) => {
    j.on.forEach((c, condIndex) => {
      const left = parseQualified(c.left);
      const right = parseQualified(c.right);
      if (!left || !right) return;
      out.push({
        joinIndex,
        condIndex,
        sourceRef: left.ref,
        sourceCol: left.col,
        targetRef: right.ref,
        targetCol: right.col,
      });
    });
  });
  return out;
}

/** Removes a single join condition; keeps the table on the canvas by restoring an empty placeholder. */
export function removeJoinCondition(
  model: SqlQueryModel,
  joinIndex: number,
  condIndex: number
): SqlQueryModel {
  const joins = model.joins.map((j, i) => {
    if (i !== joinIndex) return j;
    const on = j.on.filter((_, x) => x !== condIndex);
    return { ...j, on: on.length > 0 ? on : [{ left: '', right: '' }] };
  });
  return { ...model, joins };
}

/** Stores a table box position (presentation-only) under its ref. */
export function setLayout(
  model: SqlQueryModel,
  ref: string,
  pos: { x: number; y: number }
): SqlQueryModel {
  return { ...model, layout: { ...(model.layout ?? {}), [ref]: pos } };
}

function stripLayout(
  layout: SqlQueryModel['layout'],
  ref: string
): SqlQueryModel['layout'] | undefined {
  if (!layout || !(ref in layout)) return layout;
  const next = { ...layout };
  delete next[ref];
  return Object.keys(next).length > 0 ? next : undefined;
}

function omitLayout(model: SqlQueryModel): SqlQueryModel {
  const next = { ...model };
  delete next.layout;
  return next;
}

// ── Join presentation (ADR 0209) ────────────────────────────────────────────────────────────────

/** What the line of a join pair shows: type, arrow ends (Access convention) and cardinality. */
export interface JoinEdgeView extends CanvasJoinEdge {
  type: SqlJoin['type'];
  /** Ref of the table that this JOIN introduces (`… LEFT JOIN <joinRef>`). */
  joinRef: string;
  /** Ref of the other side of the condition (the one that already stood in the query before). */
  otherRef: string;
  /** Arrowhead at the source or target end of the line. */
  arrowAtSource: boolean;
  arrowAtTarget: boolean;
  /** `1`/`∞` per end if a foreign key backs the relation — otherwise the field is missing. */
  cardinality?: { source: '1' | '∞'; target: '1' | '∞' };
}

/**
 * The lines of the diagram with everything they show. **Arrow as in Access:** from the table that
 * all rows come from to the table with the matching rows — so the tip sits on the side that
 * contributes only hits. `A LEFT JOIN B` → tip at B; `RIGHT` → at A; `FULL` → at both; `INNER`
 * without a tip. The cardinality comes from the foreign keys of the schema introspection: if
 * `A.x` points to `B.y`, `∞` stands at A and `1` at B.
 */
export function joinEdgeViews(
  model: SqlQueryModel,
  foreignKeys: SchemaForeignKey[] = []
): JoinEdgeView[] {
  const tables = modelTables(model);
  const byRef = new Map(tables.map((t) => [t.ref, t]));
  return joinEdges(model).flatMap((e) => {
    const join = model.joins[e.joinIndex];
    if (!join) return [];
    const joinRef = tableRefKey(join.table, join.alias);
    const sourceIsJoin = e.sourceRef === joinRef;
    const otherRef = sourceIsJoin ? e.targetRef : e.sourceRef;
    // Tip on the “only hits” side: LEFT → JOIN table, RIGHT → other side.
    const headAtJoin = join.type === 'left' || join.type === 'full';
    const headAtOther = join.type === 'right' || join.type === 'full';
    const arrowAtSource = sourceIsJoin ? headAtJoin : headAtOther;
    const arrowAtTarget = sourceIsJoin ? headAtOther : headAtJoin;

    const view: JoinEdgeView = {
      ...e,
      type: join.type,
      joinRef,
      otherRef,
      arrowAtSource,
      arrowAtTarget,
    };
    const src = byRef.get(e.sourceRef);
    const tgt = byRef.get(e.targetRef);
    if (src && tgt) {
      const card = cardinalityOf(src, e.sourceCol, tgt, e.targetCol, foreignKeys);
      if (card) view.cardinality = card;
    }
    return [view];
  });
}

function cardinalityOf(
  src: CanvasTable,
  srcCol: string,
  tgt: CanvasTable,
  tgtCol: string,
  fks: SchemaForeignKey[]
): JoinEdgeView['cardinality'] {
  for (const fk of fks) {
    // src.col REFERENCES tgt.refCol → many source rows per target row.
    if (
      fkMatches(fk.schema, fk.table, src) &&
      fk.column === srcCol &&
      fkMatches(fk.refSchema, fk.refTable, tgt) &&
      fk.refColumn === tgtCol
    ) {
      return { source: '∞', target: '1' };
    }
    if (
      fkMatches(fk.schema, fk.table, tgt) &&
      fk.column === tgtCol &&
      fkMatches(fk.refSchema, fk.refTable, src) &&
      fk.refColumn === srcCol
    ) {
      return { source: '1', target: '∞' };
    }
  }
  return undefined;
}

/**
 * Sets the type of a JOIN (join properties). From CROSS it becomes a join with an
 * empty condition to fill in; to CROSS the conditions drop out.
 */
export function setJoinType(
  model: SqlQueryModel,
  joinIndex: number,
  type: SqlJoin['type']
): SqlQueryModel {
  const joins = model.joins.map((j, i) => {
    if (i !== joinIndex) return j;
    if (type === 'cross') return { ...j, type, on: [] };
    const on = j.on.length === 0 ? [{ left: '', right: '' }] : j.on;
    return { ...j, type, on };
  });
  return { ...model, joins };
}

/**
 * Replaces the column pairs of a JOIN (join properties). Incomplete pairs drop out;
 * if none remains, the empty placeholder stands there again (the table stays on the canvas).
 */
export function setJoinConditions(
  model: SqlQueryModel,
  joinIndex: number,
  on: JoinCond[]
): SqlQueryModel {
  const complete = on.filter((c) => c.left.trim() && c.right.trim());
  const joins = model.joins.map((j, i) =>
    i === joinIndex ? { ...j, on: complete.length > 0 ? complete : [{ left: '', right: '' }] } : j
  );
  return { ...model, joins };
}

export type JoinSide = 'left' | 'right';
interface Point {
  x: number;
  y: number;
}

/**
 * Which sides a join line takes — from the position of the connectors of both column rows (`l` on
 * the left and `r` on the right each). If the target box lies on the right, the line goes from right
 * to left; if it lies on the left, the other way round. If the boxes overlap horizontally (one
 * above the other), both ends stay on the right — a short loop instead of a line straight through
 * the boxes.
 */
export function chooseJoinSides(
  sourceLeft: Point,
  sourceRight: Point,
  targetLeft: Point,
  targetRight: Point
): { source: JoinSide; target: JoinSide } {
  if (sourceRight.x <= targetLeft.x) return { source: 'right', target: 'left' };
  if (targetRight.x <= sourceLeft.x) return { source: 'left', target: 'right' };
  return { source: 'right', target: 'right' };
}
