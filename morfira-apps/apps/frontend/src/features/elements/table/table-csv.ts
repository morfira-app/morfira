import { neutralizeCsvFormula } from '@morfira/builder-shared';

/**
 * The CSV export of the table as a pure function — before, inline in the element and thus testable only via a
 * click. Every cell is put in quotes (as before) and neutralized against
 * formula injection (ADR 0173): the rows come from records that end users
 * create, and a `=HYPERLINK(…)` in them would run when opened in the spreadsheet.
 */
export function buildTableCsv(headers: readonly string[], rows: readonly unknown[][]): string {
  const cell = (value: unknown): string =>
    `"${neutralizeCsvFormula(String(value ?? '')).replace(/"/g, '""')}"`;
  const lines = [headers.map(cell).join(','), ...rows.map((row) => row.map(cell).join(','))];
  return lines.join('\n');
}
