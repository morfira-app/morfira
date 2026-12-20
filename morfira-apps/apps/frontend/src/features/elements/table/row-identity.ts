/**
 * Which identifier a table row carries (ADR 0261).
 *
 * Without a setting TanStack numbers the rows by their position — and the selection hangs on the
 * number. If the table reloads after a change and the order changes (a row that was just
 * edited moves to the top), the selection marks a foreign row, while a
 * detail form next to it still shows the old record.
 *
 * Therefore: if **all** rows carry a unique `record_key` (every `record` source, SQL with
 * write target), it is the identifier. Otherwise it stays with the position — duplicate keys (e.g.
 * from a join) must not become duplicate identifiers.
 */
export function recordKeyRowId<T>(rows: readonly T[]): ((row: T, index: number) => string) | null {
  if (rows.length === 0) return null;
  const seen = new Set<string>();
  for (const row of rows) {
    const key = (row as Record<string, unknown> | null)?.['record_key'];
    if (typeof key !== 'string' || key === '' || seen.has(key)) return null;
    seen.add(key);
  }
  return (row) => `rk:${String((row as Record<string, unknown>)['record_key'])}`;
}
