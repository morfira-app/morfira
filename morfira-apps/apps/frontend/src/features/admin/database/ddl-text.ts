/**
 * Is the text DDL (ADR 0237)? Then it goes to the translator instead of to the database as a query:
 * the first word after comments is `CREATE`, `ALTER`, `DROP` or `COMMENT`. Pure, tested.
 */
export function isDdlText(sql: string): boolean {
  const rest = sql.replace(/^(?:\s+|--[^\n]*(?:\n|$)|\/\*[\s\S]*?\*\/)*/, '');
  return /^(CREATE|ALTER|DROP|COMMENT)\b/i.test(rest);
}
