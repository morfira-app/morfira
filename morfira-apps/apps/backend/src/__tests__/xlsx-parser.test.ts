import { describe, it, expect, vi } from 'vitest';
import ExcelJS from 'exceljs';

vi.mock('../db/pool.js', () => ({
  pool: { query: vi.fn().mockResolvedValue({ rows: [], rowCount: 0 }), on: vi.fn() },
  checkDbConnection: vi.fn().mockResolvedValue(true),
}));

const { parseXlsx, plainCellValue } = await import('../services/file-parsers/parsers/xlsx.js');
const { parseFile, getFileParser } = await import('../services/file-parsers/index.js');

/** Builds an XLSX workbook in memory and returns it base64-encoded (like the endpoint). */
async function workbookBase64(rows: (string | number | Date | null)[][]): Promise<string> {
  const wb = new ExcelJS.Workbook();
  const ws = wb.addWorksheet('Test');
  rows.forEach((r) => ws.addRow(r));
  const buffer = await wb.xlsx.writeBuffer();
  return Buffer.from(buffer).toString('base64');
}

describe('xlsx file parser (ADR 0051)', () => {
  it('registers as a binary parser in the registry', () => {
    const parser = getFileParser('xlsx');
    expect(parser?.label).toBe('Excel (XLSX)');
    expect(parser?.binary).toBe(true);
  });

  it('parses header + data rows like the csv parser', async () => {
    const b64 = await workbookBase64([
      ['name', 'betrag'],
      ['Anna', 100],
      ['Ben', 250.5],
    ]);
    const records = await parseXlsx(b64);
    expect(records).toEqual([
      { data: { name: 'Anna', betrag: 100 } },
      { data: { name: 'Ben', betrag: 250.5 } },
    ]);
  });

  it('skips fully empty rows and untitled columns', async () => {
    const b64 = await workbookBase64([
      ['name', '', 'ort'],
      ['Anna', 'ignoriert', 'Berlin'],
      [null, null, null],
    ]);
    const records = await parseXlsx(b64);
    expect(records).toEqual([{ data: { name: 'Anna', ort: 'Berlin' } }]);
  });

  it('normalizes dates to ISO day strings', async () => {
    const b64 = await workbookBase64([['datum'], [new Date(Date.UTC(2026, 6, 2))]]);
    const records = await parseXlsx(b64);
    expect(records[0]?.data['datum']).toBe('2026-07-02');
  });

  it('flattens rich text and formula results', () => {
    expect(plainCellValue({ richText: [{ text: 'Hallo ' }, { text: 'Welt' }] } as never)).toBe(
      'Hallo Welt'
    );
    expect(plainCellValue({ formula: 'A1+A2', result: 3 } as never)).toBe(3);
    expect(plainCellValue(null)).toBe('');
  });

  it('is reachable through the async parseFile seam', async () => {
    const b64 = await workbookBase64([['a'], ['x']]);
    await expect(parseFile('xlsx', b64)).resolves.toEqual([{ data: { a: 'x' } }]);
  });

  it('rejects garbage input with an error', async () => {
    await expect(parseXlsx('bm90LWVpbi14bHN4')).rejects.toThrow();
  });
});
