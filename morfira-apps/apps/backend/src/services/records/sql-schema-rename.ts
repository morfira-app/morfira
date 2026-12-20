import { identifierSpans, parse, type SqlRenameResult } from './sql-table-rename.js';

/**
 * Rename a schema name in SQL text (ADR 0269) — by the same rule as renaming a
 * table (`renameTableInSql`, ADR 0235): **replace, then prove**.
 *
 * 1. Candidates are identifiers outside of strings, comments and `${…}` tokens that match the
 *    old schema and appear as a qualifier: before `.table.column` or before `.name`,
 *    if the syntax tree knows a table entry `schema.name`.
 * 2. Proof is by the parser: the syntax tree of the new text must correspond exactly to the old one,
 *    in which only the schema qualifiers (`db` on table entries, `schema` on column references)
 *    are renamed. If an alias is named like the schema and was caught too, the trees differ —
 *    then nothing is written, and the caller reports the place.
 *
 * Unqualified SQL of the app itself stays untouched: it finds its tables via the search path
 * of the role, and that follows the new name.
 *
 * **If the parser does not know the SQL** (`ILIKE '%' || … || '%'`, `substring(… from …)`, index on
 * an `ARRAY[…]` — valid Postgres that `node-sql-parser` rejects), the text itself proves (ADR
 * 0497): if the
 * name appears **everywhere** as a leading qualifier (`laden.artikel`, never alone, never after a dot),
 * it can by the grammar only be a schema — an alias, a CTE or a table of this
 * name would have to appear somewhere alone or after its schema. Otherwise it stays `blocked`. Until then
 * such queries stayed on the source app's schema under another abbreviation on import (five
 * of the demo bundles `/dach` and `/laden`).
 */

type Node = Record<string, unknown>;

const sameName = (a: string, b: string) => a.toLowerCase() === b.toLowerCase();
const str = (v: unknown): string | null => (typeof v === 'string' ? v : null);
const isEntry = (n: Node) => n.type !== 'column_ref' && 'as' in n && typeof n.table === 'string';

function walk(node: unknown, visit: (n: Node) => void): void {
  if (Array.isArray(node)) node.forEach((n) => walk(n, visit));
  else if (node && typeof node === 'object') {
    visit(node as Node);
    Object.values(node as Node).forEach((v) => walk(v, visit));
  }
}

/** The syntax tree without derived lists; with `t` the expectation — qualifier `from` → `to`. */
function normalize(node: unknown, t?: { from: string; to: string }): unknown {
  if (Array.isArray(node)) return node.map((n) => normalize(n, t));
  if (!node || typeof node !== 'object') return node;
  const obj = node as Node;
  const qualifierKeys = t
    ? obj.type === 'column_ref'
      ? ['schema']
      : isEntry(obj)
        ? ['db', 'schema']
        : []
    : [];
  const out: Node = {};
  for (const [k, v] of Object.entries(obj)) {
    if (k === 'tableList' || k === 'columnList' || k === 'loc') continue;
    const s = str(v);
    out[k] =
      t && qualifierKeys.includes(k) && s !== null && sameName(s, t.from) ? t.to : normalize(v, t);
  }
  return out;
}

/** Renames the schema qualifier `from` to `to`. */
export function renameSchemaInSql(sql: string, from: string, to: string): SqlRenameResult {
  const spans = identifierSpans(sql);
  const matches = (i: number) => {
    const s = spans[i];
    return s !== undefined && (s.quoted ? s.name === from : sameName(s.name, from));
  };
  const joined = (a: number, b: number) =>
    spans[a] !== undefined &&
    spans[b] !== undefined &&
    sql.slice(spans[a].end, spans[b].start).trim() === '.';
  if (!spans.some((_, i) => matches(i))) return { status: 'unchanged' };

  let before: unknown;
  try {
    before = parse(sql);
  } catch {
    return renameSchemaLexically(sql, spans, matches, joined, to);
  }
  const tables = new Set<string>();
  walk(before, (n) => {
    const db = str(n.db) ?? str(n.schema);
    if (isEntry(n) && db !== null && sameName(db, from)) tables.add(String(n.table).toLowerCase());
  });

  const hits = spans.filter((s, i) => {
    if (!matches(i) || joined(i - 1, i) || !joined(i, i + 1)) return false;
    if (joined(i + 1, i + 2)) return true; // schema.tabelle.spalte
    return tables.has(spans[i + 1]!.name.toLowerCase());
  });
  if (hits.length === 0) return { status: 'unchanged' };

  const out = ersetze(sql, hits, to);

  let after: unknown;
  try {
    after = parse(out);
  } catch {
    return { status: 'blocked', reason: 'parse' };
  }
  return JSON.stringify(normalize(before, { from, to })) === JSON.stringify(normalize(after))
    ? { status: 'rewritten', sql: out }
    : { status: 'blocked', reason: 'ambiguous' };
}

/**
 * The return path without a syntax tree (ADR 0497): rewrite only if **every** occurrence of the name is a
 * leading qualifier before an identifier (`laden.artikel`, `laden.artikel.preis`,
 * `laden.f(…)`). If the name appears even once alone (`FROM t laden`, `WITH laden AS`, `laden.*`)
 * or after a dot (`s.laden`), it could be an alias, a CTE or a table — then
 * `blocked` as before.
 */
function renameSchemaLexically(
  sql: string,
  spans: ReturnType<typeof identifierSpans>,
  matches: (i: number) => boolean,
  joined: (a: number, b: number) => boolean,
  to: string
): SqlRenameResult {
  const hits: typeof spans = [];
  for (let i = 0; i < spans.length; i++) {
    if (!matches(i)) continue;
    if (joined(i - 1, i) || !joined(i, i + 1)) return { status: 'blocked', reason: 'parse' };
    hits.push(spans[i]!);
  }
  return hits.length === 0
    ? { status: 'unchanged' }
    : { status: 'rewritten', sql: ersetze(sql, hits, to) };
}

/** Replace the occurrences with the new name — quoted stays quoted. */
function ersetze(sql: string, hits: ReturnType<typeof identifierSpans>, to: string): string {
  let out = '';
  let pos = 0;
  for (const h of hits) {
    out += sql.slice(pos, h.start) + (h.quoted ? `"${to.replace(/"/g, '""')}"` : to);
    pos = h.end;
  }
  return out + sql.slice(pos);
}
