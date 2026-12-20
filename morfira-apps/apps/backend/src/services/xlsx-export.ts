import ExcelJS from 'exceljs';

/**
 * XLSX from columns and rows (E4). The same library and the same design as the
 * `excel_export` action step — only without an action, for the export button above a table.
 *
 * **Why server-side at all:** CSV and JSON are written by the browser itself, but for XLSX it would need
 * its own library in the bundle. ExcelJS is already in the backend; bringing it into the
 * frontend a second time would mean doubling the weight and license upkeep for one file format.
 *
 * **Why the rows are sent along** instead of reloading them here: what is to be exported is
 * what the user **sees** — filtered, sorted, in their column selection. Only the
 * client knows that; reloading on the server would miss the selection.
 */

/** Upper limit of rows per export. Above that, a list is no longer a sheet but a query. */
export const MAX_EXPORT_ROWS = 20_000;

export class ExportTooLargeError extends Error {
  constructor(rows: number) {
    super(`export exceeds ${MAX_EXPORT_ROWS} rows (got ${rows})`);
  }
}

export interface XlsxColumn {
  /** Field name in the rows. */
  key: string;
  /** Column heading in the sheet. */
  header: string;
}

/**
 * A cell value as it may go into the sheet: only **primitives** (ADR 0173). ExcelJS interprets an object by
 * its shape — `{ formula }` becomes a formula, `{ hyperlink }` a link, `{ richText }` formatted
 * text. But the rows of the export button come from the request body and those of the
 * `excel_export` step from run variables, i.e. from foreign responses; an object in them would
 * otherwise write a formula into the file that the recipient opens. Other objects become JSON text — as
 * ExcelJS wrote them before. A text starting with `=` stays text: ExcelJS stores it as a
 * string, the spreadsheet does not execute it.
 */
export function xlsxCellValue(value: unknown): string | number | boolean | Date | null {
  if (value === null || value === undefined) return null;
  if (typeof value === 'string' || typeof value === 'boolean') return value;
  if (typeof value === 'number') return value;
  if (value instanceof Date) return value;
  if (typeof value === 'bigint') return value.toString();
  if (typeof value === 'object') return JSON.stringify(value);
  return String(value);
}

/** A row with {@link xlsxCellValue} per field — the shape that `addRow` may receive. */
export function xlsxRow(row: Record<string, unknown>): Record<string, unknown> {
  const out: Record<string, unknown> = {};
  for (const [key, value] of Object.entries(row)) out[key] = xlsxCellValue(value);
  return out;
}

export async function buildXlsx(
  columns: readonly XlsxColumn[],
  rows: readonly Record<string, unknown>[],
  sheetName = 'Export'
): Promise<Buffer> {
  if (rows.length > MAX_EXPORT_ROWS) throw new ExportTooLargeError(rows.length);

  const wb = new ExcelJS.Workbook();
  // ExcelJS rejects sheet names with []:*?/\ and shortens to 31 characters — a title from the
  // configuration must not end the export with an exception.
  const ws = wb.addWorksheet(sheetName.replace(/[[\]:*?/\\]/g, ' ').slice(0, 31) || 'Export');

  // The header and key also come from the request body: as text, never as an object (ADR 0173).
  ws.columns = columns.map((c) => ({ header: String(c.header ?? ''), key: String(c.key ?? '') }));
  for (const row of rows) ws.addRow(xlsxRow(row));
  if (columns.length > 0) ws.getRow(1).font = { bold: true };

  const buf = await wb.xlsx.writeBuffer();
  return Buffer.from(buf as unknown as ArrayBuffer);
}
