/**
 * Prepares a migration file for the runner in `migrate.ts`: the runner applies every file inside
 * **its own** transaction, together with the row in `app.schema_migrations`. A file therefore must
 * not steer transactions itself.
 *
 * Most files wrap their body in exactly one `BEGIN; … COMMIT;` (written for the old runner, which
 * sent each file as one query). That frame is stripped here; the body keeps its meaning, because
 * it now runs in the runner's transaction instead. Any other transaction control (a second block,
 * `ROLLBACK`, `SAVEPOINT`, a lone `COMMIT`) is rejected before the run starts — it would end the
 * runner's transaction early and leave the migration applied but unrecorded.
 *
 * The scanner only needs to find top-level statements: it skips comments, quoted strings,
 * quoted identifiers and dollar-quoted bodies (PL/pgSQL `BEGIN … END;` lives inside those).
 */

export interface Statement {
  /** Offset of the first character of the statement in the file (comments before it excluded). */
  start: number;
  /** Offset just behind the terminating `;` (or the end of the file). */
  end: number;
  /** The statement without comments, whitespace collapsed, upper case — for keyword checks only. */
  normalized: string;
}

/** Splits SQL into top-level statements. Comments and quoted parts never split or end a statement. */
export function splitStatements(sql: string): Statement[] {
  const statements: Statement[] = [];
  let i = 0;
  let start = -1;
  let normalized = '';

  const push = (end: number) => {
    const text = normalized.replace(/\s+/g, ' ').trim();
    if (start >= 0 && text !== '' && text !== ';') {
      statements.push({ start, end, normalized: text.toUpperCase() });
    }
    start = -1;
    normalized = '';
  };

  while (i < sql.length) {
    const ch = sql[i]!;
    const next = sql[i + 1];

    if (ch === '-' && next === '-') {
      const nl = sql.indexOf('\n', i);
      i = nl === -1 ? sql.length : nl;
      normalized += ' ';
      continue;
    }
    if (ch === '/' && next === '*') {
      // Postgres block comments nest.
      let depth = 1;
      i += 2;
      while (i < sql.length && depth > 0) {
        if (sql[i] === '/' && sql[i + 1] === '*') {
          depth++;
          i += 2;
        } else if (sql[i] === '*' && sql[i + 1] === '/') {
          depth--;
          i += 2;
        } else {
          i++;
        }
      }
      normalized += ' ';
      continue;
    }
    if (/\s/.test(ch)) {
      normalized += ' ';
      i++;
      continue;
    }

    if (start < 0) start = i;

    if (ch === "'" || ch === '"') {
      // '' and "" inside are escaped quotes; in E'…' strings a backslash escapes too.
      const escapeString =
        ch === "'" && /(^|[^A-Za-z0-9_])[Ee]$/.test(sql.slice(Math.max(0, i - 2), i));
      let j = i + 1;
      while (j < sql.length) {
        if (escapeString && sql[j] === '\\') {
          j += 2;
          continue;
        }
        if (sql[j] === ch) {
          if (sql[j + 1] === ch) {
            j += 2;
            continue;
          }
          break;
        }
        j++;
      }
      normalized += ch === "'" ? "''" : '""';
      i = j + 1;
      continue;
    }
    if (ch === '$') {
      const tag = /^\$([A-Za-z_][A-Za-z_0-9]*)?\$/.exec(sql.slice(i));
      if (tag) {
        const close = sql.indexOf(tag[0], i + tag[0].length);
        i = close === -1 ? sql.length : close + tag[0].length;
        normalized += '$$';
        continue;
      }
    }
    if (ch === ';') {
      normalized += ';';
      push(i + 1);
      i++;
      continue;
    }
    normalized += ch;
    i++;
  }
  push(sql.length);
  return statements;
}

const TX_CONTROL =
  /^(BEGIN|START TRANSACTION|COMMIT|END|ROLLBACK|ABORT|SAVEPOINT|RELEASE|PREPARE TRANSACTION)\b/;
const OPENS = /^(BEGIN|START TRANSACTION)\b/;
const CLOSES = /^(COMMIT|END)\b/;

export class MigrationSqlError extends Error {}

/**
 * Returns the body the runner may execute inside its own transaction: the file unchanged, or with
 * one enclosing `BEGIN; … COMMIT;` removed. Throws `MigrationSqlError` for any other transaction
 * control.
 */
export function prepareMigrationSql(file: string, sql: string): string {
  const statements = splitStatements(sql);
  const control = statements.filter((s) => TX_CONTROL.test(s.normalized));
  if (control.length === 0) return sql;

  const first = statements[0];
  const last = statements[statements.length - 1];
  const framed =
    control.length === 2 &&
    control[0] === first &&
    control[1] === last &&
    OPENS.test(control[0].normalized) &&
    CLOSES.test(control[1].normalized);
  if (!framed || first === undefined || last === undefined) {
    const found = control.map((s) => s.normalized.replace(/;$/, '')).join(', ');
    throw new MigrationSqlError(
      `${file}: transaction control other than one enclosing BEGIN … COMMIT (${found}). ` +
        'The runner wraps every migration in its own transaction; remove it from the file.'
    );
  }
  // Blank out the frame instead of cutting it, so line numbers in Postgres errors stay right.
  const blank = (s: Statement) => sql.slice(s.start, s.end).replace(/[^\n]/g, ' ');
  return (
    sql.slice(0, first.start) +
    blank(first) +
    sql.slice(first.end, last.start) +
    blank(last) +
    sql.slice(last.end)
  );
}
