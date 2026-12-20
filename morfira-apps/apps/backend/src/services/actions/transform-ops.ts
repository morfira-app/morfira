import type { AggregateOp, TransformFilterOperator, TransformOp } from '@morfira/zod-schemas';

import { readVarPath } from '../var-path.js';

/**
 * Pure, unit-tested row transforms for the `transform`/`aggregate` action steps. Mirrors the
 * correctness-critical, data-shaping element helpers (pivot/tree/calendar/sankey): no DB access,
 * no token resolution, **no code eval** (deliberately no `new Function`
 * path — only declarative operations, so the step inherits the engine's validation/audit for free).
 */

export type Row = Record<string, unknown>;

/**
 * Read a variable value as rows — the **one** place where it is decided what passes as a
 * table.
 *
 * A **single object counts as one row**. Before, every row step threw on anything that was not an
 * array, and that hit exactly the normal case of the document chain: `ai_vision_extract` returns the
 * fields of **one** receipt as an object, `transform` required an array. Between two steps that
 * are expressly built for each other there was thus a gap that could only be closed via the record store
 * or a JS function.
 *
 * `sourceKey` may name a subfield (`antwort.body`).
 */
export function rowsFromVars(
  vars: Record<string, unknown>,
  sourceKey: string,
  label: string
): Row[] {
  const value = readVarPath(vars, sourceKey);
  if (Array.isArray(value)) return value as Row[];
  if (value !== null && typeof value === 'object') return [value as Row];
  throw new Error(`${label}: vars.${sourceKey} is neither an array of rows nor a single object`);
}

/**
 * Access to a **second** set of rows — for `join`.
 *
 * The transformations stay pure: the caller hands the lookup in as a function, instead of
 * this file knowing the run variables. If it is missing, only `join` fails — with a
 * message that says what is missing.
 */
export type RowLookup = (key: string) => unknown;

/**
 * A field of a row — a column of the same name wins, otherwise a dot counts as a path
 * (`volumeInfo.title`, `items.0.id`).
 *
 * Foreign responses are nested (Google Books: `volumeInfo.industryIdentifiers`). Until
 * 2026-10-30 `filter`, `sort`, `explode`, `dedupe` and `join` read only the top level — a
 * path was an unknown column name, the result a **silent empty list**. On the
 * "Books" page the load action thus found "no matching book" for every ISBN. The intent of a dot is
 * unambiguous; whoever really has a column with a dot in its name keeps it (precedence).
 */
function feld(row: Row, field: string): unknown {
  if (Object.prototype.hasOwnProperty.call(row, field) || !field.includes('.')) return row[field];
  let cur: unknown = row;
  for (const teil of field.split('.')) {
    if (cur === null || typeof cur !== 'object') return undefined;
    cur = (cur as Record<string, unknown>)[teil];
  }
  return cur;
}

/** Sets a path without mutating: copies along the way, the remaining branches are shared. */
function mitPfad(row: Row, teile: string[], value: unknown): Row {
  const [kopf, ...rest] = teile;
  if (kopf === undefined) return row;
  if (rest.length === 0) return { ...row, [kopf]: value };
  const innen = row[kopf];
  const basis = innen !== null && typeof innen === 'object' && !Array.isArray(innen) ? innen : {};
  return { ...row, [kopf]: mitPfad(basis as Row, rest, value) };
}

/**
 * Resolves the comparison value of every `filter` operation via `resolve` — the caller (the step)
 * knows the token context, the transformation itself stays pure.
 *
 * Until 2026-10-30 `filter` compared with the **literal** text: `value: "${params.isbn}"` never matched.
 * Every other step resolves `${…}` in its text fields, and that is exactly what the assistant expected
 * on the "Books" page — the load action found "no matching book" for every ISBN.
 */
export function filterWerteAufloesen(
  operations: TransformOp[],
  resolve: (template: string) => string
): TransformOp[] {
  return operations.map((op) =>
    op.op === 'filter' && op.value !== undefined && op.value.includes('${')
      ? { ...op, value: resolve(op.value) }
      : op
  );
}

/** Apply an ordered list of declarative operations to a rows array (left-to-right). */
export function applyTransform(rows: Row[], operations: TransformOp[], lookup?: RowLookup): Row[] {
  let out = rows;
  for (const op of operations) {
    out = applyOne(out, op, lookup);
  }
  return out;
}

function applyOne(rows: Row[], op: TransformOp, lookup?: RowLookup): Row[] {
  switch (op.op) {
    case 'rename':
      return rows.map((r) => {
        if (!Object.prototype.hasOwnProperty.call(r, op.from)) return r;
        const { [op.from]: moved, ...rest } = r;
        return { ...rest, [op.to]: moved };
      });
    case 'filter':
      return rows.filter((r) => matchesFilter(feld(r, op.field), op.operator, op.value));
    case 'select':
      return rows.map((r) => {
        const next: Row = {};
        for (const f of op.fields) {
          if (Object.prototype.hasOwnProperty.call(r, f)) next[f] = r[f];
        }
        return next;
      });
    case 'drop':
      return rows.map((r) => {
        const next: Row = { ...r };
        for (const f of op.fields) delete next[f];
        return next;
      });
    case 'sort':
      return sortRows(rows, op.field, op.dir);
    case 'limit':
      return rows.slice(0, op.count);
    case 'date':
      // Without `to` back to the same place — for a path into the path, not into a column
      // "a.b" (ADR 0375).
      return rows.map((r) =>
        op.to
          ? { ...r, [op.to]: applyDateOp(r, op) }
          : mitPfad(r, op.field.split('.'), applyDateOp(r, op))
      );
    case 'compute':
      return rows.map((r) => ({ ...r, [op.to]: applyCompute(r, op) }));
    case 'join':
      return applyJoin(rows, op, lookup);
    case 'unpivot':
      return applyUnpivot(rows, op);
    case 'dedupe':
      return applyDedupe(rows, op);
    case 'flatten':
      return rows.map((r) => flattenRow(r, op));
    case 'explode':
      return applyExplode(rows, op);
  }
}

type JoinOp = Extract<TransformOp, { op: 'join' }>;
type UnpivotOp = Extract<TransformOp, { op: 'unpivot' }>;
type DedupeOp = Extract<TransformOp, { op: 'dedupe' }>;
type FlattenOp = Extract<TransformOp, { op: 'flatten' }>;
type ExplodeOp = Extract<TransformOp, { op: 'explode' }>;

/** Key value as a string — `1` and `'1'` should match, `null` never. */
function joinKey(value: unknown): string | null {
  if (value === null || value === undefined || value === '') return null;
  return String(value);
}

/**
 * Fetch fields from a second set of rows. The lookup side is indexed **once**
 * (not searched per row); with several matches the first wins — a join that multiplies rows
 * would be a different operation and should be named so.
 */
function applyJoin(rows: Row[], op: JoinOp, lookup?: RowLookup): Row[] {
  if (!lookup) {
    throw new Error(`transform: op 'join' needs a row lookup (vars.${op.withKey} is not readable)`);
  }
  const raw = lookup(op.withKey);
  if (!Array.isArray(raw)) {
    throw new Error(`transform: join source vars.${op.withKey} is not an array of rows`);
  }
  const rightField = op.rightField ?? op.leftField;
  const index = new Map<string, Row>();
  for (const entry of raw as Row[]) {
    const key = entry ? joinKey(feld(entry, rightField)) : null;
    if (key !== null && !index.has(key)) index.set(key, entry);
  }

  const out: Row[] = [];
  for (const row of rows) {
    const key = joinKey(feld(row, op.leftField));
    const match = key === null ? undefined : index.get(key);
    if (!match) {
      if (op.keep === 'all') out.push(row);
      continue;
    }
    const taken = op.fields ?? Object.keys(match).filter((f) => f !== rightField);
    const merged: Row = { ...row };
    for (const field of taken) {
      if (!Object.prototype.hasOwnProperty.call(match, field)) continue;
      merged[`${op.prefix ?? ''}${field}`] = match[field];
    }
    out.push(merged);
  }
  return out;
}

/** Columns become rows. Without `fields` everything that is not in `keep` is turned. */
function applyUnpivot(rows: Row[], op: UnpivotOp): Row[] {
  const out: Row[] = [];
  for (const row of rows) {
    const keys = Object.keys(row);
    const turning = op.fields ?? keys.filter((k) => !(op.keep ?? []).includes(k));
    const kept: Row = {};
    for (const k of op.keep ?? keys.filter((k2) => !turning.includes(k2))) {
      if (Object.prototype.hasOwnProperty.call(row, k)) kept[k] = row[k];
    }
    for (const field of turning) {
      if (!Object.prototype.hasOwnProperty.call(row, field)) continue;
      const value = row[field];
      if (op.dropEmpty && (value === null || value === undefined || value === '')) continue;
      out.push({ ...kept, [op.nameField]: field, [op.valueField]: value });
    }
  }
  return out;
}

/** Remove duplicates; the first row wins. */
function applyDedupe(rows: Row[], op: DedupeOp): Row[] {
  const seen = new Set<string>();
  const out: Row[] = [];
  for (const row of rows) {
    const signature = op.fields
      ? JSON.stringify(op.fields.map((f) => feld(row, f) ?? null))
      : JSON.stringify(row);
    if (seen.has(signature)) continue;
    seen.add(signature);
    out.push(row);
  }
  return out;
}

/** Nested objects into columns. Arrays stay as they are — that is what `explode` is for. */
function flattenRow(row: Row, op: FlattenOp): Row {
  const spread = (value: unknown, prefix: string, depth: number, into: Row): void => {
    if (depth <= 0 || value === null || typeof value !== 'object' || Array.isArray(value)) {
      into[prefix] = value;
      return;
    }
    for (const [k, v] of Object.entries(value as Row)) {
      spread(v, prefix === '' ? k : `${prefix}${op.separator}${k}`, depth - 1, into);
    }
  };

  if (op.field !== undefined) {
    const value = row[op.field];
    if (value === null || typeof value !== 'object' || Array.isArray(value)) return row;
    const out: Row = { ...row };
    delete out[op.field];
    spread(value, op.field, op.depth, out);
    return out;
  }

  const out: Row = {};
  spread(row, '', op.depth, out);
  return out;
}

/** An array field becomes several rows. */
function applyExplode(rows: Row[], op: ExplodeOp): Row[] {
  const out: Row[] = [];
  // A path (`volumeInfo.industryIdentifiers`): each element takes the **place** of the array,
  // the rest of the row stays as it is — `volumeInfo.industryIdentifiers.identifier` then reads
  // exactly one element. Without a dot it stays with merging into the row.
  for (const row of rows) {
    const pfad = op.field.includes('.') && !Object.prototype.hasOwnProperty.call(row, op.field);
    const value = feld(row, op.field);
    if (!Array.isArray(value) || value.length === 0) {
      if (op.keepEmpty) out.push(row);
      continue;
    }
    if (pfad && !op.into) {
      for (const item of value) out.push(mitPfad(row, op.field.split('.'), item));
      continue;
    }
    const rest: Row = { ...row };
    delete rest[op.field];
    for (const item of value) {
      if (op.into) {
        out.push({ ...rest, [op.into]: item });
      } else if (item !== null && typeof item === 'object' && !Array.isArray(item)) {
        out.push({ ...rest, ...(item as Row) });
      } else {
        out.push({ ...rest, [op.field]: item });
      }
    }
  }
  return out;
}

type DateOp = Extract<TransformOp, { op: 'date' }>;
type ComputeOp = Extract<TransformOp, { op: 'compute' }>;

// All date math runs in **UTC** so results are deterministic regardless of the server timezone.
function formatDate(d: Date, fmt: DateOp['format']): string {
  if (fmt === 'de') return d.toLocaleDateString('de-DE', { timeZone: 'UTC' });
  // Only the year (ADR 0375): book and CD services return `2001-10-15`, `2008-07` or `2008` — the
  // "Jahr" (year) field should get `2001` or `2008` in all three cases.
  if (fmt === 'year') return String(d.getUTCFullYear());
  if (fmt === 'date') return d.toISOString().slice(0, 10);
  return d.toISOString();
}

/** Declarative date operation on one row's field. Invalid dates pass through as null. */
function applyDateOp(row: Row, op: DateOp): unknown {
  // A path as with `filter` — the date is often nested (`volumeInfo.publishedDate`).
  const raw = feld(row, op.field);
  const d = raw instanceof Date ? raw : new Date(String(raw ?? ''));
  if (Number.isNaN(d.getTime())) return null;

  switch (op.action) {
    case 'format':
      return formatDate(d, op.format ?? 'date');
    case 'add': {
      const out = new Date(d);
      if (op.addMonths) out.setUTCMonth(out.getUTCMonth() + op.addMonths);
      if (op.addDays) out.setUTCDate(out.getUTCDate() + op.addDays);
      return formatDate(out, op.format ?? 'date');
    }
    case 'diff': {
      const other = new Date(String(row[op.otherField ?? ''] ?? ''));
      if (Number.isNaN(other.getTime())) return null;
      return Math.round((d.getTime() - other.getTime()) / 86_400_000); // whole days
    }
    case 'start_of':
    case 'end_of': {
      const out = startOrEnd(d, op.unit ?? 'month', op.action === 'end_of');
      return formatDate(out, op.format ?? 'date');
    }
  }
}

function startOrEnd(d: Date, unit: NonNullable<DateOp['unit']>, end: boolean): Date {
  const y = d.getUTCFullYear();
  const m = d.getUTCMonth();
  if (unit === 'year') {
    return new Date(Date.UTC(y, end ? 11 : 0, end ? 31 : 1));
  }
  if (unit === 'month') {
    return end ? new Date(Date.UTC(y, m + 1, 0)) : new Date(Date.UTC(y, m, 1));
  }
  if (unit === 'week') {
    const day = (d.getUTCDay() + 6) % 7; // Monday = 0
    return new Date(Date.UTC(y, m, d.getUTCDate() - day + (end ? 6 : 0)));
  }
  return new Date(Date.UTC(y, m, d.getUTCDate())); // day → date portion only
}

/** Whitelisted arithmetic over two numeric fields (no eval). Division by zero → null. */
function applyCompute(row: Row, op: ComputeOp): unknown {
  const l = Number(row[op.left]);
  const r = Number(row[op.right]);
  if (Number.isNaN(l) || Number.isNaN(r)) return null;
  switch (op.operator) {
    case '+':
      return l + r;
    case '-':
      return l - r;
    case '*':
      return l * r;
    case '/':
      return r === 0 ? null : l / r;
  }
}

function matchesFilter(
  value: unknown,
  operator: TransformFilterOperator,
  target?: string
): boolean {
  const empty = value === null || value === undefined || value === '';
  if (operator === 'empty') return empty;
  if (operator === 'not_empty') return !empty;

  const right = target ?? '';
  const left = value === null || value === undefined ? '' : String(value);

  switch (operator) {
    case '==':
      return left === right;
    case '!=':
      return left !== right;
    case 'contains':
      return left.includes(right);
    case '>':
      return Number(left) > Number(right);
    case '<':
      return Number(left) < Number(right);
    case '>=':
      return Number(left) >= Number(right);
    case '<=':
      return Number(left) <= Number(right);
  }
}

/** Stable-ish sort: numeric when both sides parse as numbers, otherwise locale string compare. */
function sortRows(rows: Row[], field: string, dir: 'asc' | 'desc'): Row[] {
  const factor = dir === 'desc' ? -1 : 1;
  return [...rows].sort((a, b) => {
    const av = feld(a, field);
    const bv = feld(b, field);
    const an = Number(av);
    const bn = Number(bv);
    if (!Number.isNaN(an) && !Number.isNaN(bn) && av !== '' && bv !== '') {
      return (an - bn) * factor;
    }
    return String(av ?? '').localeCompare(String(bv ?? '')) * factor;
  });
}

/**
 * Aggregate a rows array. Without `groupBy` returns a single record of metrics; with `groupBy`
 * returns one record per group (the group field plus the metrics).
 */
export function aggregateRows(
  rows: Row[],
  operations: AggregateOp[],
  groupBy?: string
): Row | Row[] {
  if (groupBy) {
    const groups = new Map<unknown, Row[]>();
    for (const row of rows) {
      const key = row[groupBy] ?? null;
      const bucket = groups.get(key);
      if (bucket) bucket.push(row);
      else groups.set(key, [row]);
    }
    const result: Row[] = [];
    for (const [key, groupRows] of groups) {
      const entry: Row = { [groupBy]: key };
      for (const op of operations) entry[resultField(op)] = computeAgg(groupRows, op);
      result.push(entry);
    }
    return result;
  }

  const flat: Row = {};
  for (const op of operations) flat[resultField(op)] = computeAgg(rows, op);
  return flat;
}

function resultField(op: AggregateOp): string {
  return op.resultField ?? `${op.op}_${op.field ?? 'rows'}`;
}

function computeAgg(rows: Row[], op: AggregateOp): unknown {
  const values =
    op.field === undefined
      ? rows.map(() => 1)
      : rows
          .map((r) => r[op.field as string])
          .filter((v) => v !== null && v !== undefined && v !== '');
  const nums = values.map(Number).filter((n) => !Number.isNaN(n));

  switch (op.op) {
    case 'count':
      return op.field === undefined ? rows.length : values.length;
    case 'count_distinct':
      return new Set(values).size;
    case 'sum':
      return nums.reduce((a, b) => a + b, 0);
    case 'avg':
      return nums.length > 0 ? nums.reduce((a, b) => a + b, 0) / nums.length : null;
    case 'min':
      return nums.length > 0 ? Math.min(...nums) : null;
    case 'max':
      return nums.length > 0 ? Math.max(...nums) : null;
    case 'first':
      return values.length > 0 ? values[0] : null;
    case 'last':
      return values.length > 0 ? values[values.length - 1] : null;
    case 'collect':
      return values;
  }
}
