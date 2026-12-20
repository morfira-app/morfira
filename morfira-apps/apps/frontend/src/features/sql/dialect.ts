import { PostgreSQL, MySQL, MSSQL, type SQLDialect } from '@codemirror/lang-sql';
import { connectorTypeSchema, type ConnectorType } from '@morfira/zod-schemas';

/**
 * Dialect bridge for SQL editor and builder. The dialect is derived from the chosen connector type;
 * the local pool is Postgres. One place at which CodeMirror highlighting (`SQLDialect`)
 * and the `buildSql` generation (`SqlBuilderDialect`) obtain their dialect rules.
 */

export type SqlDialectId = ConnectorType;

/** What the connection list delivers about a connection — enough to know its SQL dialect. */
export interface ConnectionDialectInfo {
  type: ConnectorType;
  config?: { dialect?: 'postgres' | 'mysql' | 'mssql' } | null;
}

/**
 * The SQL dialect a connection speaks (ADR 0205): its type — except `remote`, behind which any
 * database may sit, so it names its dialect once in its config (default Postgres). `undefined` =
 * the local pool (Postgres).
 */
export function connectionDialect(c?: ConnectionDialectInfo | null): SqlDialectId | undefined {
  if (!c) return undefined;
  if (c.type === 'remote') return c.config?.dialect ?? 'postgres';
  return c.type;
}

/**
 * `connectionDialect` for loosely typed connector lists (`type` as plain string from the API): an
 * unknown type yields `undefined` (= Postgres, the local default) instead of a wrong cast.
 */
export function dialectOf(
  c?: { type?: string; config?: ConnectionDialectInfo['config'] } | null
): SqlDialectId | undefined {
  const parsed = connectorTypeSchema.safeParse(c?.type);
  if (!parsed.success) return undefined;
  return connectionDialect({ type: parsed.data, config: c?.config ?? null });
}

/** Display name of a dialect (product names, not translated). */
export function dialectLabel(id?: SqlDialectId): string {
  switch (id) {
    case 'mssql':
      return 'SQL Server (T-SQL)';
    case 'mysql':
      return 'MySQL';
    case 'mariadb':
      return 'MariaDB';
    case 'cockroachdb':
      return 'CockroachDB (PostgreSQL)';
    case 'redshift':
      return 'Redshift (PostgreSQL)';
    case 'yugabytedb':
      return 'YugabyteDB (PostgreSQL)';
    case 'timescaledb':
      return 'TimescaleDB (PostgreSQL)';
    default:
      return 'PostgreSQL';
  }
}

/** The `node-sql-parser` database name for a dialect (ADR 0206). */
export type ParserDatabase = 'PostgresQL' | 'MySQL' | 'MariaDB' | 'TransactSQL';
export function parserDatabase(id?: SqlDialectId): ParserDatabase {
  switch (id) {
    case 'mssql':
      return 'TransactSQL';
    case 'mysql':
      return 'MySQL';
    case 'mariadb':
      return 'MariaDB';
    default:
      return 'PostgresQL';
  }
}

/** Maps a connector type (or undefined = local pool) to a CodeMirror SQL dialect for highlighting. */
export function connectorTypeToDialect(type?: SqlDialectId): SQLDialect {
  switch (type) {
    case 'mssql':
      return MSSQL;
    case 'mysql':
    case 'mariadb':
      return MySQL;
    default:
      return PostgreSQL;
  }
}

export interface SqlBuilderDialect {
  id: SqlDialectId;
  /** Quotes a (possibly dotted) identifier per dialect, escaping the closing delimiter. */
  quote(identifier: string): string;
  /** True when row limiting uses `SELECT TOP n` instead of a trailing `LIMIT n`. */
  usesTopN: boolean;
  /**
   * True when the dialect knows `ILIKE` (Postgres family). MySQL/MariaDB and T-SQL do not — there a
   * plain `LIKE` already compares case-insensitively under the usual collations.
   */
  supportsIlike: boolean;
  /** True when the dialect has `FULL [OUTER] JOIN` — MySQL/MariaDB do not. */
  supportsFullJoin: boolean;
}

function quoteWith(open: string, close: string, escaped: string) {
  return (identifier: string): string =>
    identifier
      .split('.')
      .map((part) => `${open}${part.replaceAll(close, escaped)}${close}`)
      .join('.');
}

const POSTGRES: SqlBuilderDialect = {
  id: 'postgres',
  quote: quoteWith('"', '"', '""'),
  usesTopN: false,
  supportsIlike: true,
  supportsFullJoin: true,
};
const MYSQL: SqlBuilderDialect = {
  id: 'mysql',
  quote: quoteWith('`', '`', '``'),
  usesTopN: false,
  supportsIlike: false,
  supportsFullJoin: false,
};
const MSSQL_DIALECT: SqlBuilderDialect = {
  id: 'mssql',
  quote: quoteWith('[', ']', ']]'),
  usesTopN: true,
  supportsIlike: false,
  supportsFullJoin: true,
};

export function builderDialect(type?: SqlDialectId): SqlBuilderDialect {
  switch (type) {
    case 'mssql':
      return MSSQL_DIALECT;
    case 'mysql':
    case 'mariadb':
      return MYSQL;
    default:
      return POSTGRES;
  }
}
