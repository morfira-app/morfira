/**
 * Does a writing statement hit **all** rows? (ADR 0220) — `UPDATE`/`DELETE` without `WHERE` and
 * `TRUNCATE`. The `write` step runs such a thing only with explicit confirmation (`allRows`);
 * the UI asks beforehand. Shared by backend (enforcement) and frontend (follow-up question), so that
 * both read it the same way.
 *
 * Deliberately a small lexer instead of a parser: it skips comments, strings and
 * quoted names and counts parentheses — a `WHERE` in a subquery (`SET a = (SELECT … WHERE …)`)
 * does not count for the outer statement. Multiple statements (`;`) are each checked individually.
 */

export type SqlStatementKind = 'select' | 'insert' | 'update' | 'delete' | 'truncate' | 'other';

export interface SqlStatementScope {
  kind: SqlStatementKind;
  /** Does the statement without a condition hit every row of its table? */
  allRows: boolean;
}

const STATEMENT_KEYWORDS = new Set(['SELECT', 'INSERT', 'UPDATE', 'DELETE', 'TRUNCATE', 'MERGE']);

/** Words at parenthesis level 0, per statement — without comments, strings and quoted names. */
function topLevelWords(sql: string): string[][] {
  const statements: string[][] = [[]];
  let depth = 0;
  let i = 0;
  while (i < sql.length) {
    const ch = sql[i]!;
    const next = sql[i + 1];
    if (ch === '-' && next === '-') {
      const end = sql.indexOf('\n', i);
      i = end < 0 ? sql.length : end + 1;
      continue;
    }
    if (ch === '/' && next === '*') {
      const end = sql.indexOf('*/', i + 2);
      i = end < 0 ? sql.length : end + 2;
      continue;
    }
    if (ch === "'" || ch === '"' || ch === '`' || ch === '[') {
      const close = ch === '[' ? ']' : ch;
      i++;
      while (i < sql.length) {
        if (sql[i] === close) {
          // A doubled quotation mark is one character, not an end.
          if (sql[i + 1] === close && close !== ']') {
            i += 2;
            continue;
          }
          break;
        }
        i++;
      }
      i++;
      continue;
    }
    if (ch === '$') {
      // Dollar quoting in Postgres: $$…$$ or $tag$…$tag$.
      const tag = /^\$[A-Za-z_]*\$/.exec(sql.slice(i))?.[0];
      if (tag) {
        const end = sql.indexOf(tag, i + tag.length);
        i = end < 0 ? sql.length : end + tag.length;
        continue;
      }
    }
    if (ch === '(') depth++;
    else if (ch === ')') depth = Math.max(0, depth - 1);
    else if (ch === ';' && depth === 0) statements.push([]);
    else if (/[A-Za-z_]/.test(ch)) {
      const word = /^[A-Za-z_][A-Za-z0-9_]*/.exec(sql.slice(i))![0];
      if (depth === 0) statements[statements.length - 1]!.push(word.toUpperCase());
      i += word.length;
      continue;
    }
    i++;
  }
  return statements.filter((s) => s.length > 0);
}

function scopeOf(words: string[]): SqlStatementScope {
  const first = words.find((w) => STATEMENT_KEYWORDS.has(w));
  if (!first) return { kind: 'other', allRows: false };
  if (first === 'TRUNCATE') return { kind: 'truncate', allRows: true };
  if (first === 'UPDATE' || first === 'DELETE') {
    // The WHERE after the statement word — a WHERE of a CTE before it is in parentheses.
    const at = words.indexOf(first);
    const hasWhere = words.slice(at + 1).includes('WHERE');
    return { kind: first === 'UPDATE' ? 'update' : 'delete', allRows: !hasWhere };
  }
  if (first === 'INSERT') return { kind: 'insert', allRows: false };
  if (first === 'SELECT') return { kind: 'select', allRows: false };
  return { kind: 'other', allRows: false };
}

/** The statements of an SQL text with kind and “hits all rows”. */
export function sqlStatementScopes(sql: string): SqlStatementScope[] {
  return topLevelWords(sql).map(scopeOf);
}

/**
 * Does the text create a table that a later statement can read — `CREATE …` or `SELECT … INTO`? For
 * whoever judges a statement without running the ones before it (ADR 0641).
 */
export function sqlCreatesTable(sql: string): boolean {
  return topLevelWords(sql).some(
    (words) =>
      words[0] === 'CREATE' ||
      (words.find((w) => STATEMENT_KEYWORDS.has(w)) === 'SELECT' && words.includes('INTO'))
  );
}

/** Does any statement of the text hit all rows of its table? */
export function sqlTouchesAllRows(sql: string): boolean {
  return sqlStatementScopes(sql).some((s) => s.allRows);
}
