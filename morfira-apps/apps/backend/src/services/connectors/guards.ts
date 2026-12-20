import { AppError } from '../../middleware/error-handler.js';
import type { ConnectorRecord } from './types.js';

/**
 * Only read queries may run against external connectors (data-source surface): strip leading
 * comments/whitespace, then require the query to start with SELECT or WITH. A statement that
 * begins with SELECT/WITH cannot be a DML/DDL statement, which avoids false positives from
 * columns literally named "delete"/"update".
 *
 * **And it must stay at *one* statement** (audit S-11). The first-word check alone says
 * nothing about the rest: `SELECT 1; DELETE FROM t` passes it, and MSSQL (`request.query`) executes
 * the whole **batch** — so the protection ended after the first semicolon. PostgreSQL and MySQL
 * catch this via real `READ ONLY` transactions. **For T-SQL the semicolon is not enough either**
 * (`SELECT 1 DELETE FROM t` is a batch without `;`): the MSSQL driver therefore rolls back every query
 * and checks `assertTsqlReadOnly` beforehand (ADR 0168). The `remote` driver delegates
 * enforcement to its service.
 */
export function assertReadOnly(sqlText: string): void {
  const stripped = sqlText.replace(/^\s*(--[^\n]*\n|\/\*[\s\S]*?\*\/|\s)+/g, '').trimStart();
  if (!/^(with|select)\b/i.test(stripped)) {
    throw new AppError(400, 'READ_ONLY', 'Only SELECT/WITH queries are allowed on connectors');
  }
  if (hasStatementSeparator(stripped)) {
    throw new AppError(
      400,
      'READ_ONLY',
      'Only a single statement is allowed on connectors (found a second statement after ";")'
    );
  }
  const fn = findDeniedFunctionCall(stripped);
  if (fn) {
    throw new AppError(
      400,
      'READ_ONLY',
      `The server function "${fn}" is not allowed in a reading query`
    );
  }
}

/**
 * Server functions that a read query **must not** call (ADR 0204) — a transitional
 * blocklist until per-app roles draw the boundary in the database.
 * Today authored SQL runs as superuser, and a READ-ONLY transaction only forbids writing:
 *
 * - **Altering the session:** `set_config(…, false)` survives the `COMMIT` and stays on the
 *   pool connection — the next, **foreign** request runs with the altered role or time limit.
 *   The same applies to session-wide advisory locks.
 * - **Leaving the server:** reading files (`pg_read_file`, `pg_ls_dir`, MySQL `load_file`),
 *   exporting/importing large objects, foreign databases (`dblink`), terminating processes, reloading
 *   configuration.
 * - **Bypassing the check:** `query_to_xml('…')` and `ts_stat('…')` execute a query passed as a
 *   string — this scanner deliberately does not look inside strings.
 *
 * A blocklist is not a boundary but a refusal with a reason; the boundary is drawn by permissions.
 */
const DENIED_FUNCTIONS = new Set(
  [
    'set_config',
    'pg_advisory_lock pg_advisory_lock_shared pg_try_advisory_lock pg_try_advisory_lock_shared',
    'pg_read_file pg_read_binary_file pg_stat_file pg_ls_dir pg_ls_logdir pg_ls_waldir',
    'pg_ls_tmpdir pg_ls_archive_statusdir lo_import lo_export load_file',
    'dblink dblink_exec dblink_connect dblink_connect_u dblink_send_query',
    'pg_terminate_backend pg_cancel_backend pg_reload_conf pg_rotate_logfile pg_promote',
    'query_to_xml query_to_xmlschema query_to_xml_and_xmlschema cursor_to_xml ts_stat',
  ].flatMap((group) => group.split(' '))
);

/** Line end in the sense of a `--` comment; better to end too early than to take code for a comment. */
const LINE_END = /[\n\r\v\f\u0085\u2028\u2029]/;
const IDENT_CHAR = /[\p{L}\p{N}_$]/u;

/** Index of the next character after whitespace and comments from `i`. */
function skipTrivia(sql: string, start: number): number {
  let i = start;
  while (i < sql.length) {
    const ch = sql[i]!;
    if (/\s/.test(ch)) {
      i++;
    } else if (ch === '-' && sql[i + 1] === '-') {
      const end = sql.slice(i + 2).search(LINE_END);
      i = end === -1 ? sql.length : i + 2 + end + 1;
    } else if (ch === '/' && sql[i + 1] === '*') {
      const end = sql.indexOf('*/', i + 2);
      i = end === -1 ? sql.length : end + 2;
    } else {
      break;
    }
  }
  return i;
}

/**
 * The first call of a blocked server function outside strings and comments —
 * or `null`. Also recognizes the quoted (`"set_config"(…)`) and the schema-qualified form
 * (`pg_catalog.set_config(…)`): a name counts as a call if `(` follows after whitespace/comments.
 * Pure and tested like `hasStatementSeparator`; when in doubt it raises a false alarm, never the reverse.
 */
export function findDeniedFunctionCall(sql: string): string | null {
  let i = 0;
  while (i < sql.length) {
    const ch = sql[i]!;
    const next = sql[i + 1];
    let name: string;
    if (ch === '-' && next === '-') {
      const rest = sql.slice(i + 2).search(LINE_END);
      i = rest === -1 ? sql.length : i + 2 + rest + 1;
      continue;
    } else if (ch === '/' && next === '*') {
      const end = sql.indexOf('*/', i + 2);
      i = end === -1 ? sql.length : end + 2;
      continue;
    } else if (ch === "'") {
      i = skipQuoted(sql, i, ch);
      continue;
    } else if (ch === '"' || ch === '`') {
      // Quoted identifier: can be a function name (`"set_config"(…)`).
      const end = skipQuoted(sql, i, ch);
      name = sql.slice(i + 1, end - 1).replaceAll(ch + ch, ch);
      i = end;
    } else if (ch === '[') {
      const end = sql.indexOf(']', i + 1);
      name = sql.slice(i + 1, end === -1 ? sql.length : end);
      i = end === -1 ? sql.length : end + 1;
    } else if (IDENT_CHAR.test(ch)) {
      let end = i + 1;
      while (end < sql.length && IDENT_CHAR.test(sql[end]!)) end++;
      name = sql.slice(i, end).toLowerCase();
      i = end;
    } else {
      i++;
      continue;
    }
    if (DENIED_FUNCTIONS.has(name.toLowerCase()) && sql[skipTrivia(sql, i)] === '(') {
      return name.toLowerCase();
    }
  }
  return null;
}

/**
 * Whether anything other than whitespace and comments follows after a `;` — strings,
 * quoted identifiers and comments are skipped, so that a semicolon
 * *in* a value (`WHERE t = 'a;b'`) does not end a statement. Pure and tested: the rule is the
 * safeguard, a regex over the raw text would not be.
 */
export function hasStatementSeparator(sql: string): boolean {
  let i = 0;
  while (i < sql.length) {
    const ch = sql[i]!;
    const next = sql[i + 1];
    if (ch === '-' && next === '-') {
      const end = sql.indexOf('\n', i);
      i = end === -1 ? sql.length : end + 1;
    } else if (ch === '/' && next === '*') {
      const end = sql.indexOf('*/', i + 2);
      i = end === -1 ? sql.length : end + 2;
    } else if (ch === "'" || ch === '"' || ch === '`') {
      i = skipQuoted(sql, i, ch);
    } else if (ch === '[') {
      // T-SQL identifier: [Meine Spalte]
      const end = sql.indexOf(']', i + 1);
      i = end === -1 ? sql.length : end + 1;
    } else if (ch === ';') {
      return sql.slice(i + 1).replace(/(--[^\n]*\n?|\/\*[\s\S]*?\*\/|\s)+/g, '') !== '';
    } else {
      i++;
    }
  }
  return false;
}

/** Across a string/an identifier; doubled quote = escape. */
function skipQuoted(sql: string, start: number, quote: string): number {
  let i = start + 1;
  while (i < sql.length) {
    if (sql[i] === quote) {
      if (sql[i + 1] === quote) {
        i += 2;
        continue;
      }
      return i + 1;
    }
    i++;
  }
  return sql.length;
}

/**
 * Keywords with which a T-SQL batch can write **after** a harmless `SELECT`, leave the
 * transaction or leave the server (ADR 0168). T-SQL needs **no** semicolon between two
 * statements: `SELECT 1 DELETE FROM t` is a valid batch of two
 * statements, and `hasStatementSeparator` sees nothing in it. Only **reserved**
 * words are included — nobody may write them unescaped as column or table names, so there is
 * no false alarm on a legitimate read query. Non-reserved commands (`DISABLE TRIGGER`,
 * `RECEIVE`) are caught by the always-rolled-back transaction in the driver; **`COMMIT`/`ROLLBACK`/`SAVE`/
 * `BEGIN`** are here because they would end exactly that transaction.
 */
const TSQL_WRITE_KEYWORDS = new Set(
  [
    // Data and schema
    'INSERT UPDATE DELETE MERGE TRUNCATE DROP CREATE ALTER INTO WRITETEXT UPDATETEXT BULK',
    // Procedures and dynamic SQL (a procedure may do anything, even COMMIT)
    'EXEC EXECUTE',
    // Transaction control — would end the driver's protective transaction
    'COMMIT ROLLBACK SAVE BEGIN',
    // Permissions, session, server
    'GRANT REVOKE DENY USE SETUSER REVERT SHUTDOWN KILL RECONFIGURE DBCC BACKUP RESTORE',
    'CHECKPOINT WAITFOR',
    // Access to other servers — no transaction from here applies there
    'OPENROWSET OPENQUERY OPENDATASOURCE',
  ].flatMap((group) => group.split(' '))
);

const WORD_CHAR = /[\p{L}\p{N}_@#$]/u;

/**
 * The first write keyword outside strings, identifiers (`[…]`, `"…"`) and
 * comments — or `null`. Pure and tested like `hasStatementSeparator`. When skipping, the
 * scanner ends rather **too early** than the server (block comments not nested, `]]` not as
 * escape, every line break ends `--`): then at worst it takes text for code and raises a
 * false alarm, never the reverse.
 */
export function findTsqlWriteKeyword(sql: string): string | null {
  let i = 0;
  while (i < sql.length) {
    const ch = sql[i]!;
    const next = sql[i + 1];
    if (ch === '-' && next === '-') {
      const rest = sql.slice(i + 2).search(LINE_END);
      i = rest === -1 ? sql.length : i + 2 + rest + 1;
    } else if (ch === '/' && next === '*') {
      const end = sql.indexOf('*/', i + 2);
      i = end === -1 ? sql.length : end + 2;
    } else if (ch === "'" || ch === '"') {
      i = skipQuoted(sql, i, ch);
    } else if (ch === '[') {
      const end = sql.indexOf(']', i + 1);
      i = end === -1 ? sql.length : end + 1;
    } else if (WORD_CHAR.test(ch)) {
      let end = i + 1;
      while (end < sql.length && WORD_CHAR.test(sql[end]!)) end++;
      const word = sql.slice(i, end).toUpperCase();
      i = end;
      // `@variable` and `#temp` are names, not keywords.
      if (word.startsWith('@') || word.startsWith('#')) continue;
      if (TSQL_WRITE_KEYWORDS.has(word)) return word;
      // A number literal ends where the letters begin: `SELECT 1DELETE FROM t` is for the
      // server `SELECT 1` + `DELETE FROM t`. If the word begins with a digit or `$` (money), every
      // contained keyword therefore counts.
      if (/^[\d$]/.test(word)) {
        for (const kw of TSQL_WRITE_KEYWORDS) if (word.includes(kw)) return kw;
      }
    } else {
      i++;
    }
  }
  return null;
}

/**
 * Early warning for T-SQL (MSSQL driver, ADR 0168): in addition to `assertReadOnly` no
 * write keyword anywhere in the batch. The actual boundary is the always-rolled-back
 * transaction in the driver — this check delivers the understandable refusal and keeps out the words
 * that could end that transaction.
 */
export function assertTsqlReadOnly(sqlText: string): void {
  assertReadOnly(sqlText);
  const keyword = findTsqlWriteKeyword(sqlText);
  if (keyword) {
    throw new AppError(
      400,
      'READ_ONLY',
      `Only reading queries are allowed on connectors (found "${keyword}" in the T-SQL batch)`
    );
  }
}

/** Stable cache key for a connector's pool — changes when the identity-relevant config changes. */
export function connectorPoolKey(c: ConnectorRecord): string {
  const { host, port, database, user, ssl, sslRejectUnauthorized, sslCaCert } = c.config;
  const sslPart = ssl
    ? `ssl${sslRejectUnauthorized === false ? '-noverify' : ''}${sslCaCert ? '-ca' : ''}`
    : '';
  return `${c.id}:${host}:${port ?? ''}:${database}:${user ?? ''}:${sslPart}`;
}
