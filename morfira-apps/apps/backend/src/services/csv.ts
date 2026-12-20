/**
 * Minimal, dependency-free CSV serializer (RFC 4180 compliant enough for exports). Used
 * for the audit log CSV export (extension idea 7) — a governance/compliance feature that
 * other platforms often hide behind enterprise licenses; free here (Apache-2.0).
 */

import { neutralizeCsvFormula } from '@morfira/builder-shared';

export interface CsvColumn {
  /** Key in the row. */
  key: string;
  /** Column heading in the header row. */
  header: string;
}

/**
 * Escapes a cell value: objects → JSON, dangerous start (`=`/`+`/`-`/`@`) → `'` in front
 * (formula injection, ADR 0173 — user names and details in the audit log are foreign text), special characters
 * → in quotes + doubled.
 */
export function csvCell(value: unknown): string {
  if (value === null || value === undefined) return '';
  // A date as ISO text — `JSON.stringify` turned it into `"2026-…"` including quotes that
  // stayed in the cell (found in the export spike).
  const raw =
    value instanceof Date
      ? value.toISOString()
      : typeof value === 'object'
        ? JSON.stringify(value)
        : typeof value === 'string'
          ? value
          : String(value);
  const str = neutralizeCsvFormula(raw);
  if (/[",\r\n]/.test(str)) return `"${str.replaceAll('"', '""')}"`;
  return str;
}

/**
 * Serializes rows to CSV (CRLF line endings, one header row from the column headers). Pure
 * function — no I/O, fully testable.
 */
export function toCsv(rows: ReadonlyArray<Record<string, unknown>>, columns: ReadonlyArray<CsvColumn>): string {
  const header = columns.map((c) => csvCell(c.header)).join(',');
  const body = rows.map((row) => columns.map((c) => csvCell(row[c.key])).join(','));
  return [header, ...body].join('\r\n');
}
