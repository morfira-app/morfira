import { createRequire } from 'node:module';

/**
 * Rename a table name in SQL text — **replace, then prove** (rewrite where safe, otherwise
 * block).
 *
 * 1. Only identifiers outside of strings, comments and `${…}` tokens are replaced that
 *    exactly match the old name (unquoted case-insensitively, quoted exactly).
 * 2. Proof is by the parser: the syntax tree of the new text must correspond **exactly** to that of the old one,
 *    in which only the table references (`table`) are renamed. If a column
 *    or an alias anywhere is named like the table, the trees differ — then nothing is written, and the
 *    caller blocks the rename with this place.
 *
 * The text keeps its shape (indentation, comments): only the identifiers change, the text is
 * the truth (ADR 0206). Applies to SQL that runs against the own database (Postgres).
 */

const require = createRequire(import.meta.url);
const { Parser } = require('node-sql-parser/build/postgresql') as {
  Parser: new () => { astify: (sql: string, opt?: object) => unknown };
};
const parser = new Parser();
const OPT = { database: 'PostgresQL' };

export type SqlRenameResult =
  | { status: 'unchanged' }
  | { status: 'rewritten'; sql: string }
  | { status: 'blocked'; reason: 'parse' | 'ambiguous' };

interface Span {
  start: number;
  end: number;
  /** The identifier without quotation marks. */
  name: string;
  quoted: boolean;
}

/**
 * The identifiers of the text — strings (`'…'`, `E'…'`, `$tag$…$tag$`), comments and
 * `${…}` tokens are skipped. An identifier is a word (`[A-Za-z_][A-Za-z0-9_$]*`) or
 * `"…"`; keywords drop out later, because they do not match the table name.
 */
export function identifierSpans(sql: string): Span[] {
  const spans: Span[] = [];
  let i = 0;
  while (i < sql.length) {
    const c = sql[i]!;
    const next = sql[i + 1];
    if (c === '-' && next === '-') {
      const nl = sql.indexOf('\n', i);
      i = nl === -1 ? sql.length : nl + 1;
    } else if (c === '/' && next === '*') {
      const end = sql.indexOf('*/', i + 2);
      i = end === -1 ? sql.length : end + 2;
    } else if (c === '$' && next === '{') {
      const end = sql.indexOf('}', i + 2);
      i = end === -1 ? sql.length : end + 1;
    } else if (c === '$' && /[A-Za-z_$]/.test(next ?? '')) {
      const m = /^\$([A-Za-z_]*)\$/.exec(sql.slice(i));
      if (m) {
        const tag = m[0];
        const end = sql.indexOf(tag, i + tag.length);
        i = end === -1 ? sql.length : end + tag.length;
      } else {
        i += 1;
      }
    } else if (c === "'") {
      let j = i + 1;
      while (j < sql.length) {
        if (sql[j] === "'" && sql[j + 1] === "'") j += 2;
        else if (sql[j] === "'") break;
        else j += 1;
      }
      i = j + 1;
    } else if (c === '"') {
      let j = i + 1;
      let name = '';
      while (j < sql.length) {
        if (sql[j] === '"' && sql[j + 1] === '"') {
          name += '"';
          j += 2;
        } else if (sql[j] === '"') break;
        else {
          name += sql[j];
          j += 1;
        }
      }
      spans.push({ start: i, end: j + 1, name, quoted: true });
      i = j + 1;
    } else if (/[A-Za-z_]/.test(c)) {
      let j = i + 1;
      while (j < sql.length && /[A-Za-z0-9_$]/.test(sql[j]!)) j += 1;
      // `E'…'` strings: the E belongs to the string, not to an identifier.
      if (j === i + 1 && (c === 'E' || c === 'e') && sql[j] === "'") {
        i = j;
        continue;
      }
      spans.push({ start: i, end: j, name: sql.slice(i, j), quoted: false });
      i = j;
    } else {
      i += 1;
    }
  }
  return spans;
}

/** `${…}` tokens as neutral placeholders — the parser does not know them (spike V3 of the SQL editor). */
function maskTokens(sql: string): string {
  let n = 0;
  return sql.replace(/\$\{[^}]*\}/g, () => `__tok_${n++}__`);
}

export function parse(sql: string): unknown {
  return parser.astify(maskTokens(sql), OPT);
}

interface Target {
  schema: string;
  from: string;
  to: string;
  qualifiedOnly: boolean;
}

function sameName(a: string, b: string): boolean {
  return a.toLowerCase() === b.toLowerCase();
}

type Node = Record<string, unknown>;

function walk(node: unknown, visit: (n: Node) => void): void {
  if (Array.isArray(node)) node.forEach((n) => walk(n, visit));
  else if (node && typeof node === 'object') {
    visit(node as Node);
    Object.values(node as Node).forEach((v) => walk(v, visit));
  }
}

const str = (v: unknown): string | null => (typeof v === 'string' ? v : null);

/** A table entry (FROM, JOIN, INSERT INTO, UPDATE …) is hit by the rename. */
function entryHit(n: Node, t: Target): boolean {
  const table = str(n.table);
  const db = str(n.db);
  return (
    table !== null &&
    sameName(table, t.from) &&
    (db === null ? !t.qualifiedOnly : sameName(db, t.schema))
  );
}

const isEntry = (n: Node) => n.type !== 'column_ref' && 'as' in n && typeof n.table === 'string';

/**
 * What does an unqualified `from.` before a column point to? To the table entry without alias that is so
 * named, or to an alias of that name. If such entries point partly to the renamed and partly to
 * another table (`… FROM kino.filme JOIN stamm.filme`), the assignment is not provable — provided that
 * any column is qualified that way at all.
 */
function columnQualifier(ast: unknown, t: Target): 'rename' | 'keep' | 'ambiguous' {
  let hits = 0;
  let others = 0;
  let used = false;
  walk(ast, (n) => {
    if (n.type === 'column_ref') {
      const table = str(n.table);
      if (table !== null && str(n.schema) === null && sameName(table, t.from)) used = true;
      return;
    }
    if (!isEntry(n)) return;
    const alias = str(n.as);
    if (alias === null && sameName(String(n.table), t.from)) {
      if (entryHit(n, t)) hits += 1;
      else others += 1;
    } else if (alias !== null && sameName(alias, t.from)) others += 1;
  });
  if (hits > 0 && others > 0 && used) return 'ambiguous';
  return hits > 0 ? 'rename' : 'keep';
}

/**
 * The syntax tree without derived lists (they carry the names as text and compare nothing). With
 * `target` the expectation: renamed are the matched table entries, the schema-qualified
 * column references (`kino.filme.titel`) and — after `columnQualifier` — the unqualified ones.
 */
function normalize(node: unknown, target?: Target, renameColumnQualifier = false): unknown {
  if (Array.isArray(node)) return node.map((n) => normalize(n, target, renameColumnQualifier));
  if (!node || typeof node !== 'object') return node;
  const obj = node as Node;
  let hit = false;
  if (target) {
    const table = str(obj.table);
    if (obj.type === 'column_ref' && table !== null && sameName(table, target.from)) {
      const schema = str(obj.schema);
      hit = schema === null ? renameColumnQualifier : sameName(schema, target.schema);
    } else if (isEntry(obj)) {
      hit = entryHit(obj, target);
    }
  }
  const out: Node = {};
  for (const [k, v] of Object.entries(obj)) {
    if (k === 'tableList' || k === 'columnList' || k === 'loc') continue;
    out[k] = k === 'table' && hit ? target!.to : normalize(v, target, renameColumnQualifier);
  }
  return out;
}

function matches(span: Span, name: string): boolean {
  return span.quoted ? span.name === name : span.name.toLowerCase() === name.toLowerCase();
}

/** The identifier before `.name` — the schema of a table reference or the table of a column. */
function qualifierBefore(sql: string, spans: Span[], idx: number): Span | null {
  const prev = spans[idx - 1];
  return prev !== undefined && sql.slice(prev.end, spans[idx]!.start).trim() === '.' ? prev : null;
}

/**
 * Renames the table `schema.from` to `to`. Matched are `schema.from` and — except with
 * `qualifiedOnly` — the unqualified `from` (own SQL runs with the app schema in the search path).
 * `qualifiedOnly` applies to SQL of other apps that point to the table via a grant: there
 * an unqualified `from` means the other app's own table.
 */
export function renameTableInSql(
  sql: string,
  target: { schema: string; from: string; to: string; qualifiedOnly?: boolean }
): SqlRenameResult {
  const t: Target = { ...target, qualifiedOnly: target.qualifiedOnly ?? false };
  const spans = identifierSpans(sql);
  if (!spans.some((s) => matches(s, t.from))) return { status: 'unchanged' };
  // SQL of another app reaches the table only via `schema.from`. If that appears nowhere, there is
  // nothing to rename — even if the parser cannot read the SQL. Otherwise every
  // same-named table of another app (`dach.auftraege` next to `pruefstand.auftraege`) would consider its
  // unreadable SQL affected, and deleting the app would report a dependency that does
  // not exist.
  if (
    t.qualifiedOnly &&
    !spans.some((s, idx) => {
      const q = qualifierBefore(sql, spans, idx);
      return matches(s, t.from) && q !== null && matches(q, t.schema);
    })
  ) {
    return { status: 'unchanged' };
  }

  let before: unknown;
  try {
    before = parse(sql);
  } catch {
    return { status: 'blocked', reason: 'parse' };
  }
  const qualifier = columnQualifier(before, t);
  if (qualifier === 'ambiguous') return { status: 'blocked', reason: 'ambiguous' };

  const hits = spans.filter((s, idx) => {
    if (!matches(s, t.from)) return false;
    const q = qualifierBefore(sql, spans, idx);
    if (q !== null) return matches(q, t.schema);
    // `from.column` — a column qualifier, otherwise a table reference.
    if (sql.slice(s.end).trimStart().startsWith('.')) return qualifier === 'rename';
    return !t.qualifiedOnly;
  });
  if (hits.length === 0) return { status: 'unchanged' };

  let out = '';
  let pos = 0;
  for (const h of hits) {
    out += sql.slice(pos, h.start) + (h.quoted ? `"${t.to.replace(/"/g, '""')}"` : t.to);
    pos = h.end;
  }
  out += sql.slice(pos);

  let after: unknown;
  try {
    after = parse(out);
  } catch {
    return { status: 'blocked', reason: 'parse' };
  }
  const expected = JSON.stringify(normalize(before, t, qualifier === 'rename'));
  const actual = JSON.stringify(normalize(after));
  return expected === actual
    ? { status: 'rewritten', sql: out }
    : { status: 'blocked', reason: 'ambiguous' };
}
