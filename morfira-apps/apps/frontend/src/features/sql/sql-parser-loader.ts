import { parserDatabase, type ParserDatabase, type SqlDialectId } from './dialect.js';
import type { SqlAstParser } from './sql-parse-model.js';

/**
 * Loads the SQL parser **only for the dialect needed** and only when the graphical draft
 * needs it (rule 28, ADR 0206). Every build of `node-sql-parser` weighs a few hundred KB; the
 * main bundle stays free of it. A parser loaded once is reused.
 */

type ParserCtor = new () => SqlAstParser;
type ParserModule = { Parser?: ParserCtor; default?: { Parser?: ParserCtor } };

const LOADERS: Record<ParserDatabase, () => Promise<unknown>> = {
  PostgresQL: () => import('node-sql-parser/build/postgresql'),
  MySQL: () => import('node-sql-parser/build/mysql'),
  MariaDB: () => import('node-sql-parser/build/mariadb'),
  TransactSQL: () => import('node-sql-parser/build/transactsql'),
};

const cache = new Map<ParserDatabase, Promise<SqlAstParser>>();

/** The parser of the dialect — throws if the build cannot be loaded (e.g. offline). */
export function loadSqlParser(dialect: SqlDialectId | undefined): Promise<SqlAstParser> {
  const db = parserDatabase(dialect);
  let pending = cache.get(db);
  if (!pending) {
    pending = LOADERS[db]().then((raw) => {
      // The build is CommonJS: depending on the bundler the export stands directly or under
      // `default`.
      const mod = raw as ParserModule;
      const Ctor = mod.Parser ?? mod.default?.Parser;
      if (!Ctor) throw new Error(`node-sql-parser build for ${db} has no Parser export`);
      return new Ctor();
    });
    // A failure should be allowed to reload on the next attempt, not hang forever.
    pending.catch(() => cache.delete(db));
    cache.set(db, pending);
  }
  return pending;
}
