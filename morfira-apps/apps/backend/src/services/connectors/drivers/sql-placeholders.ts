/**
 * Postgres-style `$n` placeholders → other SQL dialects. The token resolver always emits
 * `$n` bound params (`resolveSqlTokens`); the postgres driver runs them natively, but
 * mysql wants positional `?` and mssql named `@pN`. Pure + unit-tested.
 */

/**
 * mysql/mariadb: `$n` → `?`, returning the params in `?`-occurrence order (a `$n` used
 * twice binds its value twice, since `?` is strictly positional).
 */
export function toPositionalParams(
  sql: string,
  values: unknown[]
): { text: string; params: unknown[] } {
  const params: unknown[] = [];
  const text = sql.replace(/\$(\d+)/g, (_match, n: string) => {
    params.push(values[Number(n) - 1]);
    return '?';
  });
  return { text, params };
}

/** mssql: `$n` → `@pN`; the driver binds the values as request inputs `p1`…`pN` (1-based). */
export function toNamedParams(sql: string): string {
  return sql.replace(/\$(\d+)/g, (_match, n: string) => `@p${n}`);
}
