import ExcelJS from 'exceljs';
import type { SeedRecord } from '../../records/record-store.js';
import { registerFileParser } from '../registry.js';
import { FileParseError, optionNumber, optionString, type FileParserOptions } from '../types.js';
import { assertZipWithinLimits } from '../zip-limits.js';

/**
 * XLSX parser (ADR 0051): one worksheet, one header row, below it one record per row —
 * the same convention as the CSV parser. Binary format: the content arrives base64-encoded
 * (`binary: true`). exceljs is already a dependency of the `excel_export` step (MIT) — import and
 * export share the library.
 *
 * **Sheet and header row are options.** Before, it was hard "first sheet, first row"; a
 * workbook with a cover sheet or two title rows above it thus produced a table made of header-row
 * debris. The default stays the first sheet and row 1 — the common case costs no input.
 */

/** Sheet choice: empty = first sheet, number = 1-based index, otherwise the sheet name. */
function pickSheet(workbook: ExcelJS.Workbook, wanted: string): ExcelJS.Worksheet {
  const sheets = workbook.worksheets;
  if (sheets.length === 0) {
    throw new FileParseError('bad_structure', 'xlsx: the workbook has no sheets');
  }
  if (!wanted) return sheets[0]!;

  const asIndex = Number(wanted);
  if (Number.isInteger(asIndex) && asIndex >= 1) {
    const sheet = sheets[asIndex - 1];
    if (!sheet) {
      throw new FileParseError('bad_structure', `xlsx: sheet ${asIndex} does not exist`, {
        expected: `1..${sheets.length}`,
        actual: asIndex,
        context: sheets.map((s) => s.name).join(', '),
      });
    }
    return sheet;
  }

  const byName =
    sheets.find((s) => s.name === wanted) ?? sheets.find((s) => s.name.trim() === wanted.trim());
  if (!byName) {
    throw new FileParseError('bad_structure', `xlsx: no sheet named '${wanted}'`, {
      actual: wanted,
      context: sheets.map((s) => s.name).join(', '),
    });
  }
  return byName;
}

/** Translate Excel cell values into flat data values (RichText/hyperlink/formula → result). */
export function plainCellValue(value: ExcelJS.CellValue): unknown {
  if (value === null || value === undefined) return '';
  if (value instanceof Date) return value.toISOString().slice(0, 10);
  if (typeof value === 'object') {
    if ('richText' in value) return value.richText.map((r) => r.text).join('');
    if ('text' in value) return value.text;
    if ('result' in value) return plainCellValue(value.result as ExcelJS.CellValue);
    if ('error' in value) return String(value.error);
    return '';
  }
  return value;
}

export async function parseXlsx(
  base64: string,
  options?: FileParserOptions
): Promise<SeedRecord[]> {
  const workbook = new ExcelJS.Workbook();
  const bytes = Buffer.from(base64, 'base64');
  // Before opening: exceljs unpacks every entry fully into memory — a zip bomb
  // in the attachment would hit the whole process (ADR 0176).
  assertZipWithinLimits(bytes);
  try {
    // exceljs@4 types load() with the old Buffer type — the double cast is a no-op
    // against the outdated type definition (documented special case, coding rule 6).
    await workbook.xlsx.load(bytes as unknown as Parameters<typeof workbook.xlsx.load>[0]);
  } catch (err) {
    throw new FileParseError('unreadable', 'xlsx: the workbook could not be opened', {
      context: err instanceof Error ? err.message : String(err),
    });
  }

  const sheet = pickSheet(workbook, optionString(options, 'sheet', ''));
  const headerRow = optionNumber(options, 'headerRow', 1);

  const header: string[] = [];
  sheet.getRow(headerRow).eachCell({ includeEmpty: true }, (cell, col) => {
    header[col - 1] = String(plainCellValue(cell.value) ?? '').trim();
  });
  if (header.length === 0 || header.every((h) => !h)) {
    throw new FileParseError('bad_header', `xlsx: row ${headerRow} carries no field names`, {
      row: headerRow,
      context: sheet.name,
    });
  }

  const records: SeedRecord[] = [];
  sheet.eachRow({ includeEmpty: false }, (row, rowNumber) => {
    if (rowNumber <= headerRow) return;
    const data: Record<string, unknown> = {};
    let hasValue = false;
    header.forEach((field, idx) => {
      if (!field) return;
      const value = plainCellValue(row.getCell(idx + 1).value);
      if (value !== '' && value !== null) hasValue = true;
      data[field] = value;
    });
    if (hasValue) records.push({ data });
  });
  return records;
}

registerFileParser({
  format: 'xlsx',
  label: 'Excel (XLSX)',
  binary: true,
  parse: parseXlsx,
  options: [
    { key: 'sheet', type: 'text', default: '' },
    { key: 'headerRow', type: 'number', default: 1 },
  ],
});
