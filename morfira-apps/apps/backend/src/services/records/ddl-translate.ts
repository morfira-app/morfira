import { createRequire } from 'node:module';
import type { CollectionSchemaInput, FieldRename, RecordField } from '@morfira/zod-schemas';

/**
 * DDL translator (ADR 0237): `CREATE TABLE`, `ALTER TABLE`,
 * `CREATE INDEX`, `COMMENT ON COLUMN`, `DROP TABLE`, `CREATE/DROP VIEW` are translated into **schema changes**
 * that the DDL service executes — with the same impact preview, the same snapshot
 * and the same log as the form. **The text is never executed.** Pure and without a database.
 *
 * **Never falsify:** the syntax tree is read via an allowlist. If it contains something the
 * translator does not know (trigger, partition, `COLLATE`, an expression index, a type without a field type …),
 * the statement is **rejected** and the reason named — it is never executed with a part left out.
 * What can only be mapped less precisely (`varchar(80)` → text without a length limit) appears
 * as a note in the preview.
 *
 * This module closes two gaps of the parser (spike V4) narrowly: `ALTER TABLE … RENAME [COLUMN] a TO b`
 * it recognizes itself as a whole statement, and `REFERENCES t` without a column list — in Postgres the
 * primary key, here `record_key` — is completed before parsing (only outside literals).
 */

const require = createRequire(import.meta.url);
const { Parser } = require('node-sql-parser/build/postgresql') as {
  Parser: new () => { astify: (sql: string, opt?: object) => unknown };
};
const parser = new Parser();
const OPT = { database: 'PostgresQL' };

const FIXED = new Set(['record_key', '_erstellt', '_geaendert', '_anonymisiert']);
const NAME = /^[a-z][a-z0-9_]{0,62}$/;

export class DdlRejected extends Error {
  constructor(
    message: string,
    public readonly statement: number,
    public readonly text: string
  ) {
    super(message);
    this.name = 'DdlRejected';
  }
}

/** One result per table or a single operation. */
export type DdlOp =
  | {
      kind: 'schema';
      collection: string;
      /** `true`: new table; otherwise a change to an existing one. */
      created: boolean;
      schema: CollectionSchemaInput;
      renames: FieldRename[];
    }
  | { kind: 'drop_table'; collection: string; ifExists: boolean }
  | { kind: 'rename_table'; collection: string; to: string }
  | { kind: 'create_view'; name: string; sql: string; replace: boolean }
  | { kind: 'drop_view'; name: string; ifExists: boolean };

/**
 * A note on the translation — as a code, so that the UI says it in its own language (rule 14).
 * `length_dropped`/`precision_dropped`: the SQL type's limit is dropped; `number_widened`: an
 * integer becomes a number with decimal places; `timestamp_tz`: a point in time gets the time zone;
 * `exists_noop`: `IF NOT EXISTS` on an existing table; `fixed_column`: a fixed column
 * (`record_key` …) is skipped; `index_name`: the name of an index is assigned by the platform.
 */
export interface DdlNote {
  code:
    | 'length_dropped'
    | 'precision_dropped'
    | 'number_widened'
    | 'timestamp_tz'
    | 'exists_noop'
    | 'fixed_column'
    | 'index_name';
  table?: string;
  field?: string;
  value?: string;
}

export interface DdlTranslation {
  ops: DdlOp[];
  /** Less precise mappings that the preview names (never silent). */
  notes: DdlNote[];
}

export interface DdlContext {
  /** DB schema of the app: qualified names may name only this one. */
  dbSchema: string;
  /** The stored schema of a table — or `null` if it does not exist. */
  schemaOf: (collection: string) => CollectionSchemaInput | null;
  /** Is there a saved query of this name? */
  isView: (name: string) => boolean;
}

// ── Text: separate statements, mask literals ──────────────────────────────────────────────────────

/**
 * The same text with strings made unrecognizable; identifiers in `"…"` stay, as do comments
 * and `$tag$…$tag$` — same length, so that positions match. Basis for separating and completing.
 */
export function maskLiterals(sql: string): string {
  const out = sql.split('');
  const blank = (from: number, to: number) => {
    for (let k = from; k < to && k < out.length; k++) if (out[k] !== '\n') out[k] = ' ';
  };
  let i = 0;
  while (i < sql.length) {
    const c = sql[i]!;
    const next = sql[i + 1];
    if (c === '-' && next === '-') {
      const nl = sql.indexOf('\n', i);
      const end = nl === -1 ? sql.length : nl;
      blank(i, end);
      i = end;
    } else if (c === '/' && next === '*') {
      const e = sql.indexOf('*/', i + 2);
      const end = e === -1 ? sql.length : e + 2;
      blank(i, end);
      i = end;
    } else if (c === '$' && /[A-Za-z_$]/.test(next ?? '')) {
      const m = /^\$([A-Za-z_]*)\$/.exec(sql.slice(i));
      if (!m) {
        i += 1;
        continue;
      }
      const e = sql.indexOf(m[0], i + m[0].length);
      const end = e === -1 ? sql.length : e + m[0].length;
      blank(i + 1, end - 1);
      i = end;
    } else if (c === "'") {
      let j = i + 1;
      while (j < sql.length) {
        if (sql[j] === "'" && sql[j + 1] === "'") j += 2;
        else if (sql[j] === "'") break;
        else j += 1;
      }
      blank(i + 1, j);
      i = j + 1;
    } else if (c === '"') {
      const e = sql.indexOf('"', i + 1);
      i = e === -1 ? sql.length : e + 1;
    } else {
      i += 1;
    }
  }
  return out.join('');
}

/** The statements of the text (at `;` outside literals), without empty ones. */
export function splitStatements(sql: string): string[] {
  const masked = maskLiterals(sql);
  const parts: string[] = [];
  let start = 0;
  for (let i = 0; i <= masked.length; i++) {
    if (i === masked.length || masked[i] === ';') {
      const text = sql.slice(start, i);
      if (maskLiterals(text).trim().length > 0) parts.push(text.trim());
      start = i + 1;
    }
  }
  return parts;
}

/**
 * Replace strings with placeholders before parsing and read their value **ourselves** by the rules
 * of Postgres: `''` is a quotation mark, the backslash is literal. The parser interprets
 * `\n` in `'C:\daten\neu'` as a line break and leaves `''` doubled — the round trip found
 * both. `E'…'` (with escapes) is rejected instead of guessed.
 */
let literalValues: string[] = [];

function protectLiterals(stmt: string): string {
  literalValues = [];
  let out = '';
  let i = 0;
  while (i < stmt.length) {
    const c = stmt[i]!;
    const next = stmt[i + 1];
    if (c === '-' && next === '-') {
      const nl = stmt.indexOf('\n', i);
      const end = nl === -1 ? stmt.length : nl;
      out += stmt.slice(i, end);
      i = end;
    } else if (c === '/' && next === '*') {
      const e = stmt.indexOf('*/', i + 2);
      const end = e === -1 ? stmt.length : e + 2;
      out += stmt.slice(i, end);
      i = end;
    } else if (c === '"') {
      const e = stmt.indexOf('"', i + 1);
      const end = e === -1 ? stmt.length : e + 1;
      out += stmt.slice(i, end);
      i = end;
    } else if (c === "'") {
      const prev = stmt[i - 1] ?? '';
      if (/[eE]/.test(prev) && !/[A-Za-z0-9_$]/.test(stmt[i - 2] ?? '')) {
        throw new Error("E'…' strings are not supported — write the value without escapes");
      }
      let j = i + 1;
      let value = '';
      while (j < stmt.length) {
        if (stmt[j] === "'" && stmt[j + 1] === "'") {
          value += "'";
          j += 2;
        } else if (stmt[j] === "'") break;
        else {
          value += stmt[j];
          j += 1;
        }
      }
      if (j >= stmt.length) throw new Error('unterminated string');
      out += `'__lit_${literalValues.length}__'`;
      literalValues.push(value);
      i = j + 1;
    } else {
      out += c;
      i += 1;
    }
  }
  return out;
}

/** `REFERENCES t` without a column list → `REFERENCES t (record_key)` (only outside literals). */
function completeReferences(stmt: string): string {
  const masked = maskLiterals(stmt);
  // The name as a whole (`(?![\w$"])`): otherwise backtracking shortened `orte(` to `ort` + `e(` and
  // inserted the column in the middle of the name.
  const re =
    /\bREFERENCES\s+((?:"[^"]+"|[A-Za-z_][A-Za-z0-9_$]*)(?:\s*\.\s*(?:"[^"]+"|[A-Za-z_][A-Za-z0-9_$]*))?)(?![\w$"])(?!\s*[.(])/gi;
  let out = '';
  let pos = 0;
  for (const m of masked.matchAll(re)) {
    const end = (m.index ?? 0) + m[0].length;
    out += stmt.slice(pos, end) + ' (record_key)';
    pos = end;
  }
  return out + stmt.slice(pos);
}

const IDENT = String.raw`(?:"(?:[^"]|"")+"|[A-Za-z_][A-Za-z0-9_$]*)`;
const QIDENT = String.raw`${IDENT}(?:\s*\.\s*${IDENT})?`;
const RENAME_RE = new RegExp(
  String.raw`^ALTER\s+TABLE\s+(?:IF\s+EXISTS\s+)?(?:ONLY\s+)?(${QIDENT})\s+RENAME\s+(?:COLUMN\s+)?(${IDENT})\s+TO\s+(${IDENT})$`,
  'i'
);

function unquote(ident: string): string {
  const t = ident.trim();
  return t.startsWith('"') ? t.slice(1, -1).replace(/""/g, '"') : t.toLowerCase();
}

// ── Read the syntax tree ─────────────────────────────────────────────────────────────────────────

type Node = Record<string, unknown>;
const isNode = (v: unknown): v is Node => typeof v === 'object' && v !== null && !Array.isArray(v);

/** Only known keys may carry a value — anything else is a part that cannot be translated. */
function only(node: Node, allowed: string[], what: string): void {
  for (const [k, v] of Object.entries(node)) {
    if (allowed.includes(k)) continue;
    if (k === 'tableList' || k === 'columnList' || k === 'loc') continue;
    if (v === null || v === undefined || v === false) continue;
    if (Array.isArray(v) && v.length === 0) continue;
    throw new Error(`${what}: '${k}' is not supported`);
  }
}

function colName(ref: unknown): string {
  if (!isNode(ref)) throw new Error('column expected');
  if (ref.type === 'column_ref') {
    if (ref.table) throw new Error('qualified column names are not supported here');
    const c = ref.column;
    if (typeof c === 'string') return c;
    if (isNode(c) && isNode(c.expr) && typeof c.expr.value === 'string') {
      return c.expr.type === 'double_quote_string' ? c.expr.value : c.expr.value.toLowerCase();
    }
  }
  throw new Error('a plain column name is expected');
}

function literal(v: unknown): string | number | boolean | null {
  if (!isNode(v)) throw new Error('literal expected');
  switch (v.type) {
    case 'single_quote_string':
    case 'string': {
      const m = /^__lit_(\d+)__$/.exec(String(v.value));
      const value = m ? literalValues[Number(m[1])] : undefined;
      if (value === undefined) throw new Error('string literal could not be read');
      return value;
    }
    case 'number':
      return Number(v.value);
    case 'bool':
    case 'boolean':
      return Boolean(v.value);
    case 'null':
      return null;
    default:
      throw new Error(`only constant values are supported (found ${String(v.type)})`);
  }
}

interface TypeResult {
  type: RecordField['type'];
  note?: DdlNote;
}

/** SQL type → field type. Without a counterpart: error (rejected), less precise: note. */
export function fieldTypeFor(definition: unknown, column: string): TypeResult {
  if (!isNode(definition)) throw new Error(`${column}: data type expected`);
  only(definition, ['dataType', 'length', 'scale', 'suffix', 'parentheses'], `${column}: type`);
  const base = String(definition.dataType ?? '').toUpperCase();
  const suffix = Array.isArray(definition.suffix)
    ? definition.suffix.map((s) => String(s).toUpperCase()).join(' ')
    : '';
  const sized = definition.length !== undefined && definition.length !== null;
  switch (base) {
    case 'TEXT':
      return { type: 'text' };
    case 'VARCHAR':
    case 'CHARACTER VARYING':
    case 'CHAR':
    case 'CHARACTER':
      return sized
        ? {
            type: 'text',
            note: { code: 'length_dropped', field: column, value: String(definition.length) },
          }
        : { type: 'text' };
    case 'NUMERIC':
    case 'DECIMAL':
      return sized
        ? { type: 'number', note: { code: 'precision_dropped', field: column } }
        : { type: 'number' };
    case 'INT':
    case 'INTEGER':
    case 'INT4':
    case 'BIGINT':
    case 'INT8':
    case 'SMALLINT':
    case 'INT2':
    case 'REAL':
    case 'FLOAT':
    case 'FLOAT4':
    case 'FLOAT8':
    case 'DOUBLE PRECISION':
      return {
        type: 'number',
        note: { code: 'number_widened', field: column, value: base.toLowerCase() },
      };
    case 'BOOLEAN':
    case 'BOOL':
      return { type: 'boolean' };
    case 'DATE':
      return { type: 'date' };
    case 'TIMESTAMPTZ':
      return { type: 'datetime' };
    case 'TIMESTAMP':
      return suffix.includes('WITH TIME ZONE')
        ? { type: 'datetime' }
        : { type: 'datetime', note: { code: 'timestamp_tz', field: column } };
    default:
      throw new Error(`${column}: type ${base.toLowerCase() || '?'} has no field type`);
  }
}

/** `REFERENCES t (record_key) [ON DELETE …]` → reference. */
function referenceOf(def: unknown, column: string, dbSchema: string): RecordField['reference'] {
  if (!isNode(def)) throw new Error(`${column}: reference expected`);
  only(def, ['definition', 'table', 'keyword', 'on_action'], `${column}: REFERENCES`);
  const tables = Array.isArray(def.table) ? def.table : [];
  const t = tables[0];
  if (!isNode(t) || typeof t.table !== 'string' || tables.length !== 1) {
    throw new Error(`${column}: one referenced table expected`);
  }
  if (t.db && t.db !== dbSchema) {
    throw new Error(`${column}: references into another app go through a grant, not a foreign key`);
  }
  const cols = Array.isArray(def.definition) ? def.definition.map(colName) : [];
  if (cols.length !== 1 || cols[0] !== 'record_key') {
    throw new Error(`${column}: a reference points to record_key of the target table`);
  }
  const ref: NonNullable<RecordField['reference']> = { collection: t.table };
  for (const a of Array.isArray(def.on_action) ? def.on_action : []) {
    if (!isNode(a) || a.type !== 'on delete' || !isNode(a.value)) {
      throw new Error(`${column}: only ON DELETE is supported`);
    }
    const v = String(a.value.value).toLowerCase();
    if (v === 'cascade') ref.onDelete = 'cascade';
    else if (v === 'set null') ref.onDelete = 'set_null';
    else if (v === 'restrict' || v === 'no action') ref.onDelete = 'restrict';
    else throw new Error(`${column}: ON DELETE ${v} is not supported`);
  }
  return ref;
}

/** `CHECK (col IN ('a','b'))` → choice values; every other check is rejected. */
function optionsOf(check: unknown, column: string): string[] {
  const defs = isNode(check) && Array.isArray(check.definition) ? check.definition : [];
  const e = defs[0];
  if (
    defs.length !== 1 ||
    !isNode(e) ||
    e.type !== 'binary_expr' ||
    e.operator !== 'IN' ||
    colName(e.left) !== column ||
    !isNode(e.right) ||
    !Array.isArray(e.right.value)
  ) {
    throw new Error(`${column}: only CHECK (${column} IN ('…', …)) is supported`);
  }
  return e.right.value.map((v) => {
    const l = literal(v);
    if (typeof l !== 'string') throw new Error(`${column}: choice values must be text`);
    return l;
  });
}

/** A column definition → field (+ key field?). */
function fieldOf(
  def: Node,
  dbSchema: string,
  notes: DdlNote[]
): { field: RecordField; primaryKey: boolean } {
  const name = colName(def.column);
  only(
    def,
    [
      'column',
      'definition',
      'resource',
      'primary_key',
      'nullable',
      'default_val',
      'unique',
      'unique_or_primary',
      'check',
      'reference_definition',
      'type',
      'keyword',
      'action',
    ],
    name
  );
  if (!NAME.test(name)) {
    throw new Error(
      `${name}: field names use lowercase letters, digits and _, starting with a letter`
    );
  }
  const t = fieldTypeFor(def.definition, name);
  if (t.note) notes.push(t.note);
  const field: RecordField = { name, type: t.type };
  if (isNode(def.nullable) && String(def.nullable.value).toLowerCase() === 'not null') {
    field.required = true;
  }
  if (isNode(def.default_val)) {
    const value = literal(def.default_val.value);
    if (value !== null) field.default = value;
  }
  const uniq = String(def.unique ?? def.unique_or_primary ?? '').toLowerCase();
  const primaryKey = Boolean(def.primary_key) || uniq === 'primary key';
  if (uniq === 'unique' || uniq === 'unique key') field.unique = true;
  if (def.check) {
    if (field.type !== 'text') throw new Error(`${name}: choice values need a text column`);
    field.type = 'select';
    field.options = optionsOf(def.check, name);
  }
  if (def.reference_definition) {
    if (field.type !== 'text')
      throw new Error(`${name}: a reference needs a text column (record_key)`);
    field.type = 'reference';
    field.reference = referenceOf(def.reference_definition, name, dbSchema);
  }
  return { field, primaryKey };
}

function tableName(ref: unknown, ctx: DdlContext): string {
  const t = Array.isArray(ref) ? ref[0] : ref;
  if (!isNode(t) || typeof t.table !== 'string') throw new Error('table name expected');
  if (t.db && t.db !== ctx.dbSchema) {
    throw new Error(`'${String(t.db)}.${t.table}' belongs to another app — change it there`);
  }
  if (!NAME.test(t.table)) throw new Error(`table name '${t.table}' is invalid`);
  return t.table;
}

// ── Translate ────────────────────────────────────────────────────────────────────────────────────

interface Working {
  created: boolean;
  schema: CollectionSchemaInput;
  renames: FieldRename[];
  touched: boolean;
}

/**
 * Translates a script. A script is **one intention**: any number of `CREATE TABLE`/`ALTER TABLE`/
 * `CREATE INDEX`/`COMMENT ON COLUMN` (they work together, across several tables in one transaction)
 * — or exactly one of `DROP TABLE`, `ALTER TABLE … RENAME TO`, `CREATE VIEW`, `DROP VIEW`.
 *
 * `CREATE TABLE` for an **existing** table is its target definition (the “SQL” tab shows
 * exactly this text for editing): what stands there applies; what DDL cannot express
 * (labels without `COMMENT`, display field and “without foreign key” of a reference) stays.
 */
export function translateDdl(sql: string, ctx: DdlContext): DdlTranslation {
  const statements = splitStatements(sql);
  if (statements.length === 0) throw new DdlRejected('no statement', 0, '');
  const notes: DdlNote[] = [];
  const work = new Map<string, Working>();
  const single: DdlOp[] = [];

  const load = (collection: string): Working => {
    const w = work.get(collection);
    if (w) return w;
    const stored = ctx.schemaOf(collection);
    if (!stored) throw new Error(`table '${collection}' does not exist`);
    const fresh: Working = {
      created: false,
      schema: structuredClone(stored),
      renames: [],
      touched: false,
    };
    work.set(collection, fresh);
    return fresh;
  };
  const fieldIn = (w: Working, name: string): RecordField => {
    const f = w.schema.fields.find((x) => x.name === name);
    if (!f) throw new Error(`column '${name}' does not exist`);
    return f;
  };

  statements.forEach((text, idx) => {
    try {
      const renamed = RENAME_RE.exec(text.replace(/\s+/g, ' ').trim());
      if (renamed) {
        const table = renamed[1]!;
        const dot = maskLiterals(table).indexOf('.');
        const collection = unquote(dot >= 0 ? table.slice(dot + 1) : table);
        if (dot >= 0 && unquote(table.slice(0, dot)) !== ctx.dbSchema) {
          throw new Error('the table belongs to another app — change it there');
        }
        const w = load(collection);
        const from = unquote(renamed[2]!);
        const to = unquote(renamed[3]!);
        if (!NAME.test(to)) throw new Error(`field name '${to}' is invalid`);
        if (to !== from && w.schema.fields.some((f) => f.name === to)) {
          throw new Error(`column '${to}' exists already`);
        }
        fieldIn(w, from).name = to;
        if (w.schema.keyField === from) w.schema.keyField = to;
        if (!w.created) w.renames.push({ from, to });
        w.touched = true;
        return;
      }

      let ast: unknown;
      try {
        ast = parser.astify(completeReferences(protectLiterals(text)), OPT);
      } catch (err) {
        throw new Error(`cannot be read: ${(err as Error).message.split('\n')[0]?.slice(0, 120)}`, {
          cause: err,
        });
      }
      const list = Array.isArray(ast) ? ast : [ast];
      if (list.length !== 1 || !isNode(list[0])) throw new Error('one statement expected');
      const node = list[0];
      const kind = `${String(node.type)}/${String(node.keyword ?? '')}`;

      if (kind === 'create/table') {
        only(
          node,
          ['type', 'keyword', 'table', 'create_definitions', 'if_not_exists'],
          'CREATE TABLE'
        );
        const collection = tableName(node.table, ctx);
        const stored = work.get(collection)?.schema ?? ctx.schemaOf(collection);
        if (stored && node.if_not_exists) {
          notes.push({ code: 'exists_noop', table: collection });
          return;
        }
        const fields: RecordField[] = [];
        const uniqueGroups: Array<{ fields: string[] }> = [];
        let keyField: string | undefined;
        const defs = Array.isArray(node.create_definitions) ? node.create_definitions : [];
        for (const d of defs) {
          if (!isNode(d)) continue;
          if (d.resource === 'column') {
            const name = colName(d.column);
            if (FIXED.has(name)) {
              notes.push({ code: 'fixed_column', table: collection, field: name });
              continue;
            }
            const { field, primaryKey } = fieldOf(d, ctx.dbSchema, notes);
            if (primaryKey) {
              if (keyField) throw new Error('only one key field');
              keyField = field.name;
            }
            fields.push(field);
          } else if (d.resource === 'constraint') {
            applyTableConstraint(
              d,
              fields,
              ctx,
              (k) => {
                if (keyField) throw new Error('only one key field');
                keyField = k;
              },
              (g) => uniqueGroups.push({ fields: g })
            );
          } else {
            throw new Error(`CREATE TABLE: '${String(d.resource)}' is not supported`);
          }
        }
        const schema: CollectionSchemaInput = {
          fields,
          ...(keyField ? { keyField } : {}),
          ...(uniqueGroups.length > 0 ? { uniqueGroups } : {}),
        };
        if (stored) {
          // Target definition of an existing table: what cannot be expressed in DDL stays.
          for (const f of fields) {
            const old = stored.fields.find((o) => o.name === f.name);
            if (!old) continue;
            if (old.label) f.label = old.label;
            // Value limits (ADR 0300): appear in the text only as a comment — they stay as long as the type
            // is the same. Without this line, saving in the “SQL” tab would silently remove them.
            if (old.type === f.type) {
              if (old.min !== undefined) f.min = old.min;
              if (old.max !== undefined) f.max = old.max;
              if (old.maxLength !== undefined) f.maxLength = old.maxLength;
            }
            // Auto value (ADR 0259): not expressible in DDL — stays as long as the type carries it.
            if (old.auto && (f.type === 'number' || f.type === 'text') && f.default === undefined) {
              f.auto = { ...old.auto };
            }
            if (f.reference && old.reference?.collection === f.reference.collection) {
              if (old.reference.display) f.reference.display = old.reference.display;
              if (old.reference.enforce === true) f.reference.enforce = true;
            }
            if (f.type === 'text' && old.type === 'reference' && old.reference?.enforce === false) {
              f.type = 'reference';
              f.reference = { ...old.reference };
            }
          }
          const prev = work.get(collection);
          work.set(collection, {
            created: prev?.created ?? false,
            schema,
            renames: prev?.renames ?? [],
            touched: true,
          });
        } else {
          work.set(collection, { created: true, schema, renames: [], touched: true });
        }
        return;
      }

      if (kind === 'alter/table') {
        only(node, ['type', 'keyword', 'table', 'expr'], 'ALTER TABLE');
        const collection = tableName(node.table, ctx);
        const actions = Array.isArray(node.expr) ? node.expr : [];
        if (actions.length === 1 && isNode(actions[0]) && actions[0].action === 'rename') {
          const a = actions[0];
          if (a.resource !== 'table' || typeof a.table !== 'string') {
            throw new Error('only RENAME TO and RENAME COLUMN are supported');
          }
          if (!NAME.test(a.table)) throw new Error(`table name '${a.table}' is invalid`);
          if (!ctx.schemaOf(collection)) throw new Error(`table '${collection}' does not exist`);
          single.push({ kind: 'rename_table', collection, to: a.table });
          return;
        }
        const w = load(collection);
        for (const a of actions) {
          if (!isNode(a)) continue;
          applyAlterAction(a, w, ctx, notes, fieldIn);
        }
        w.touched = true;
        return;
      }

      if (kind === 'create/index') {
        only(
          node,
          [
            'type',
            'keyword',
            'index',
            'on_kw',
            'table',
            'index_columns',
            'with_before_where',
            'index_type',
            'index_using',
            'if_not_exists',
          ],
          'CREATE INDEX'
        );
        const using = isNode(node.index_using) ? String(node.index_using.type ?? '') : '';
        if (using && using.toLowerCase() !== 'btree')
          throw new Error(`index type ${using} is not supported`);
        const collection = tableName(node.table, ctx);
        const cols = Array.isArray(node.index_columns) ? node.index_columns : [];
        const unique = String(node.index_type ?? '').toLowerCase() === 'unique';
        if (unique && cols.length > 1) {
          // Unique index over several columns = unique combination (ADR 0302).
          const w = load(collection);
          const names = cols.map((c) => fieldIn(w, colName(c)).name);
          w.schema.uniqueGroups = [...(w.schema.uniqueGroups ?? []), { fields: names }];
          w.touched = true;
          if (node.index) notes.push({ code: 'index_name', table: collection, field: names[0]! });
          return;
        }
        if (cols.length !== 1) throw new Error('an index covers exactly one column here');
        const w = load(collection);
        const f = fieldIn(w, colName(cols[0]));
        if (String(node.index_type ?? '').toLowerCase() === 'unique') f.unique = true;
        else f.indexed = true;
        w.touched = true;
        if (node.index) notes.push({ code: 'index_name', table: collection, field: f.name });
        return;
      }

      if (kind === 'comment/on') {
        const target = isNode(node.target) ? node.target : null;
        if (!target || target.type !== 'column' || !isNode(target.name)) {
          throw new Error('only COMMENT ON COLUMN is supported');
        }
        const ref = target.name;
        if (typeof ref.table !== 'string')
          throw new Error('COMMENT ON COLUMN table.column expected');
        const collection = tableName([{ table: ref.table, db: ref.db ?? ref.schema }], ctx);
        const w = load(collection);
        const f = fieldIn(w, colName({ ...ref, table: null, db: null, schema: null }));
        const value = isNode(node.expr) ? literal(node.expr.expr) : null;
        if (value === null || value === '') delete f.label;
        else f.label = String(value);
        w.touched = true;
        return;
      }

      if (kind === 'drop/table') {
        only(node, ['type', 'keyword', 'name', 'prefix'], 'DROP TABLE');
        const names = Array.isArray(node.name) ? node.name : [];
        if (names.length !== 1) throw new Error('DROP TABLE takes one table here');
        const collection = tableName(names, ctx);
        const ifExists = String(node.prefix ?? '')
          .toLowerCase()
          .includes('if exists');
        if (!ctx.schemaOf(collection) && !ifExists)
          throw new Error(`table '${collection}' does not exist`);
        single.push({ kind: 'drop_table', collection, ifExists });
        return;
      }

      if (kind === 'create/view') {
        only(node, ['type', 'keyword', 'view', 'select', 'replace', 'or_replace'], 'CREATE VIEW');
        const v = isNode(node.view) ? node.view : null;
        const name = v && typeof v.view === 'string' ? v.view : null;
        if (!name || !NAME.test(name)) throw new Error('view name expected');
        if (v && v.db && v.db !== ctx.dbSchema) throw new Error('the view belongs to another app');
        const m = new RegExp(String.raw`\bAS\b`, 'i').exec(
          maskLiterals(text).slice(text.search(new RegExp(name, 'i')))
        );
        if (!m) throw new Error('CREATE VIEW … AS SELECT expected');
        const asAt = text.search(new RegExp(name, 'i')) + m.index + m[0].length;
        single.push({
          kind: 'create_view',
          name,
          sql: text.slice(asAt).trim(),
          replace: Boolean(node.replace ?? node.or_replace),
        });
        return;
      }

      if (kind === 'drop/view') {
        only(node, ['type', 'keyword', 'name', 'prefix'], 'DROP VIEW');
        const names = Array.isArray(node.name) ? node.name : [];
        if (names.length !== 1) throw new Error('DROP VIEW takes one view here');
        const name = tableName(names, ctx);
        const ifExists = String(node.prefix ?? '')
          .toLowerCase()
          .includes('if exists');
        if (!ctx.isView(name) && !ifExists) throw new Error(`saved query '${name}' does not exist`);
        single.push({ kind: 'drop_view', name, ifExists });
        return;
      }

      throw new Error(
        `${String(node.type).toUpperCase()} ${String(node.keyword ?? '').toUpperCase()} is not translated — use the form or ask an admin`
      );
    } catch (err) {
      if (err instanceof DdlRejected) throw err;
      throw new DdlRejected((err as Error).message, idx + 1, text);
    }
  });

  const schemaOps: DdlOp[] = [...work.entries()]
    .filter(([, w]) => w.touched)
    .map(([collection, w]) => ({
      kind: 'schema',
      collection,
      created: w.created,
      schema: w.schema,
      renames: w.renames,
    }));
  if (single.length > 0 && (schemaOps.length > 0 || single.length > 1)) {
    throw new DdlRejected(
      'DROP TABLE, RENAME TO, CREATE VIEW and DROP VIEW stand alone — run them as a script of their own',
      0,
      sql
    );
  }
  const renaming = schemaOps.filter((o) => o.kind === 'schema' && o.renames.length > 0);
  if (renaming.length > 0 && schemaOps.length > 1) {
    throw new DdlRejected('renaming a column works on one table per script', 0, sql);
  }
  return { ops: single.length > 0 ? single : schemaOps, notes };
}

/** Table constraint in `CREATE TABLE` / `ADD CONSTRAINT`: PRIMARY KEY, UNIQUE, CHECK, FOREIGN KEY. */
function applyTableConstraint(
  d: Node,
  fields: RecordField[],
  ctx: DdlContext,
  setKey: (field: string) => void,
  addGroup: (fields: string[]) => void
): void {
  only(
    d,
    [
      'constraint',
      'definition',
      'constraint_type',
      'keyword',
      'resource',
      'reference_definition',
      'index',
      'index_type',
    ],
    'constraint'
  );
  const type = String(d.constraint_type ?? '').toLowerCase();
  const cols = Array.isArray(d.definition) ? d.definition : [];
  const field = (name: string) => {
    const f = fields.find((x) => x.name === name);
    if (!f) throw new Error(`column '${name}' does not exist`);
    return f;
  };
  if (type === 'primary key') {
    if (cols.length !== 1) throw new Error('the key consists of one column');
    setKey(field(colName(cols[0])).name);
  } else if (type === 'unique' || type === 'unique key') {
    if (cols.length === 0) throw new Error('UNIQUE needs a column');
    // Several columns = unique combination (ADR 0302); empty values count as equal here.
    if (cols.length > 1) addGroup(cols.map((c) => field(colName(c)).name));
    else field(colName(cols[0])).unique = true;
  } else if (type === 'check') {
    const e = cols[0];
    const name = isNode(e) ? colName(e.left) : '';
    const f = field(name);
    if (f.type !== 'text' && f.type !== 'select')
      throw new Error(`${name}: choice values need a text column`);
    f.type = 'select';
    f.options = optionsOf(d, name);
  } else if (type === 'foreign key') {
    if (cols.length !== 1) throw new Error('a reference consists of one column');
    const f = field(colName(cols[0]));
    if (f.type !== 'text' && f.type !== 'reference') {
      throw new Error(`${f.name}: a reference needs a text column (record_key)`);
    }
    f.type = 'reference';
    f.reference = referenceOf(d.reference_definition, f.name, ctx.dbSchema);
  } else {
    throw new Error(`constraint ${type || '?'} is not supported`);
  }
}

/** An action of `ALTER TABLE` on the working schema. */
function applyAlterAction(
  a: Node,
  w: Working,
  ctx: DdlContext,
  notes: DdlNote[],
  fieldIn: (w: Working, name: string) => RecordField
): void {
  const action = String(a.action ?? '');
  const resource = String(a.resource ?? '');
  if (action === 'add' && resource === 'column') {
    const name = colName(a.column);
    if (w.schema.fields.some((f) => f.name === name)) {
      if (a.if_not_exists) return;
      throw new Error(`column '${name}' exists already`);
    }
    const { field, primaryKey } = fieldOf(
      { ...a, resource: 'column', definition: a.definition, if_not_exists: undefined },
      ctx.dbSchema,
      notes
    );
    if (primaryKey) throw new Error('the key field is chosen when the table is created');
    w.schema.fields.push(field);
    return;
  }
  if (action === 'drop' && resource === 'column') {
    only(
      a,
      ['action', 'resource', 'column', 'keyword', 'type', 'prefix', 'if_exists'],
      'DROP COLUMN'
    );
    const name = colName(a.column);
    const i = w.schema.fields.findIndex((f) => f.name === name);
    if (i < 0) {
      if (
        a.if_exists ||
        String(a.prefix ?? '')
          .toLowerCase()
          .includes('if exists')
      )
        return;
      throw new Error(`column '${name}' does not exist`);
    }
    if (w.schema.keyField === name) throw new Error(`'${name}' is the key field and stays`);
    w.schema.fields.splice(i, 1);
    return;
  }
  if (action === 'alter' && resource === 'column') {
    only(
      a,
      [
        'action',
        'resource',
        'column',
        'keyword',
        'type',
        'definition',
        'using',
        'nullable',
        'default_val',
      ],
      'ALTER COLUMN'
    );
    const name = colName(a.column);
    const f = fieldIn(w, name);
    if (a.definition) {
      if (a.using && !isPlainCast(a.using, name)) {
        throw new Error(
          `${name}: USING with an expression is not supported — the platform converts the values itself`
        );
      }
      const t = fieldTypeFor(a.definition, name);
      if (t.note) notes.push(t.note);
      if (f.type === 'select' && t.type === 'text') {
        delete f.options;
      }
      if (f.type === 'reference' && t.type !== 'text') delete f.reference;
      f.type = f.type === 'reference' && t.type === 'text' ? 'text' : t.type;
      if (f.type !== 'reference') delete f.reference;
      if (f.type !== 'select') delete f.options;
      return;
    }
    if (isNode(a.nullable)) {
      const set = String(a.nullable.action ?? 'set').toLowerCase() !== 'drop';
      if (set) f.required = true;
      else delete f.required;
      return;
    }
    if (isNode(a.default_val)) {
      const t = String(a.default_val.type ?? '').toLowerCase();
      if (t === 'drop default') {
        delete f.default;
      } else if (t === 'set default') {
        const v = literal(a.default_val.value);
        if (v === null) delete f.default;
        else f.default = v;
      } else {
        throw new Error(`${name}: this DEFAULT form is not supported`);
      }
      return;
    }
    throw new Error(`${name}: this ALTER COLUMN form is not supported`);
  }
  if (action === 'add' && resource === 'constraint') {
    const d = a.create_definitions;
    if (!isNode(d)) throw new Error('constraint expected');
    applyTableConstraint(
      d,
      w.schema.fields,
      ctx,
      () => {
        throw new Error('the key field is chosen when the table is created');
      },
      (g) => {
        w.schema.uniqueGroups = [...(w.schema.uniqueGroups ?? []), { fields: g }];
      }
    );
    return;
  }
  throw new Error(`ALTER TABLE ${action.toUpperCase()} ${resource.toUpperCase()} is not supported`);
}

/** `USING col::typ` — nothing but the conversion that the platform does anyway. */
function isPlainCast(using: unknown, column: string): boolean {
  return (
    isNode(using) &&
    using.type === 'cast' &&
    isNode(using.expr) &&
    using.expr.type === 'column_ref' &&
    colName(using.expr) === column
  );
}

// ── Reverse direction: schema → DDL ──────────────────────────────────────────────────────────────

/**
 * An auto value as a comment (ADR 0259) — information for the reader, not part of the target definition:
 * it is taken over from the stored schema on reading back, not from this text.
 */
/** Value limits (ADR 0300) as a comment — DDL does not express them here, the text should show them. */
function limitComment(f: RecordField): string {
  const teile: string[] = [];
  if (f.min !== undefined) teile.push(`ab ${String(f.min)}`);
  if (f.max !== undefined) teile.push(`bis ${String(f.max)}`);
  if (f.maxLength !== undefined) teile.push(`höchstens ${f.maxLength} Zeichen`);
  return teile.length > 0 ? teile.join(', ').replace(/\*\//g, '* /') : '';
}

function autoComment(auto: NonNullable<RecordField['auto']>): string {
  const teile = ['automatisch'];
  if (auto.format) teile.push(auto.format.replace(/\*\//g, '* /'));
  if (auto.reset === 'yearly') teile.push('jährlich neu');
  if (auto.reset === 'monthly') teile.push('monatlich neu');
  if (auto.start && auto.start !== 1) teile.push(`ab ${auto.start}`);
  teile.push(auto.gapless ? 'lückenlos' : 'eindeutig');
  if (auto.assignOn) {
    teile.push(
      `erst wenn ${auto.assignOn.field} = ${auto.assignOn.values.join('/')}`.replace(/\*\//g, '* /')
    );
  }
  return teile.join(', ');
}

function q(name: string): string {
  return NAME.test(name) ? name : `"${name.replace(/"/g, '""')}"`;
}

function sqlLiteral(v: unknown): string {
  if (typeof v === 'number' || typeof v === 'boolean') return String(v);
  return `'${String(v).replace(/'/g, "''")}'`;
}

const SQL_TYPE: Record<RecordField['type'], string> = {
  text: 'text',
  number: 'numeric',
  boolean: 'boolean',
  date: 'date',
  datetime: 'timestamptz',
  select: 'text',
  reference: 'text',
};

/**
 * The definition of a table as DDL (reverse direction, “SQL” tab): exactly what `translateDdl` reads as the
 * target definition — the round trip text → schema → text is the guard. The fixed columns
 * (`record_key`, `_erstellt`, …) every table has; they are not in the text.
 */
export function schemaToDdl(collection: string, schema: CollectionSchemaInput): string {
  const cols = schema.fields.map((f) => {
    const parts = [`  ${q(f.name)} ${SQL_TYPE[f.type]}`];
    if (schema.keyField === f.name) parts.push('PRIMARY KEY');
    if (f.unique) parts.push('UNIQUE');
    if (f.required) parts.push('NOT NULL');
    if (f.default !== undefined && f.default !== null)
      parts.push(`DEFAULT ${sqlLiteral(f.default)}`);
    if (f.type === 'select' && f.options && f.options.length > 0) {
      parts.push(`CHECK (${q(f.name)} IN (${f.options.map(sqlLiteral).join(', ')}))`);
    }
    if (f.type === 'reference' && f.reference && f.reference.enforce !== false) {
      parts.push(`REFERENCES ${q(f.reference.collection)} (record_key)`);
      if (f.reference.onDelete === 'cascade') parts.push('ON DELETE CASCADE');
      if (f.reference.onDelete === 'set_null') parts.push('ON DELETE SET NULL');
      if (f.reference.onDelete === 'restrict') parts.push('ON DELETE RESTRICT');
    }
    let line = parts.join(' ');
    if (f.type === 'reference' && f.reference?.enforce === false) {
      line += ` /* verweist auf ${f.reference.collection}, ohne Fremdschlüssel */`;
    }
    if (f.auto) line += ` /* ${autoComment(f.auto)} */`;
    const grenze = limitComment(f);
    if (grenze) line += ` /* ${grenze} */`;
    return line;
  });
  // Unique combinations (ADR 0302) as a table constraint — empty values count as equal.
  for (const g of schema.uniqueGroups ?? []) {
    cols.push(`  UNIQUE (${g.fields.map(q).join(', ')}) /* leer zählt als gleich */`);
  }
  const out = [`CREATE TABLE ${q(collection)} (\n${cols.join(',\n')}\n);`];
  for (const f of schema.fields) {
    if (f.indexed) {
      out.push(`CREATE INDEX ON ${q(collection)} (${q(f.name)});`);
    }
  }
  for (const f of schema.fields) {
    if (f.label)
      out.push(`COMMENT ON COLUMN ${q(collection)}.${q(f.name)} IS ${sqlLiteral(f.label)};`);
  }
  return out.join('\n');
}
