import { describe, it, expect } from 'vitest';
import ExcelJS from 'exceljs';
import { buildXlsx, ExportTooLargeError, MAX_EXPORT_ROWS } from '../services/xlsx-export.js';

/**
 * The promise of E4: a spreadsheet from the displayed rows — server-side, because ExcelJS lives in
 * the backend and should not go into the frontend bundle a second time.
 *
 * What is checked is what silently goes wrong without checking: the order of the columns (the
 * client determines it, not the row keys), sheet names that ExcelJS would reject, and the row
 * limit.
 */

async function read(buffer: Buffer) {
  const wb = new ExcelJS.Workbook();
  await wb.xlsx.load(buffer as unknown as ArrayBuffer);
  return wb;
}

const columns = [
  { key: 'nr', header: 'Nummer' },
  { key: 'betrag', header: 'Betrag' },
];

describe('buildXlsx', () => {
  it('schreibt Überschriften und Zeilen in der Spaltenreihenfolge des Clients', async () => {
    const wb = await read(
      await buildXlsx(columns, [
        // Deliberately a different key order than in `columns`.
        { betrag: 42, nr: 'R-1' },
        { nr: 'R-2', betrag: 7 },
      ])
    );
    const ws = wb.worksheets[0]!;
    expect(ws.getRow(1).values).toEqual([undefined, 'Nummer', 'Betrag']);
    expect(ws.getRow(2).values).toEqual([undefined, 'R-1', 42]);
    expect(ws.getRow(3).values).toEqual([undefined, 'R-2', 7]);
  });

  it('entschärft Blattnamen, die ExcelJS ablehnen würde', async () => {
    const wb = await read(await buildXlsx(columns, [], 'Rechnungen [2026] / Q1?'));
    expect(wb.worksheets[0]!.name).toBe('Rechnungen  2026    Q1 ');
  });

  it('kürzt zu lange Blattnamen auf das erlaubte Maß', async () => {
    const wb = await read(await buildXlsx(columns, [], 'X'.repeat(60)));
    expect(wb.worksheets[0]!.name).toHaveLength(31);
  });

  it('trägt auch ohne Zeilen die Überschriften', async () => {
    const wb = await read(await buildXlsx(columns, []));
    expect(wb.worksheets[0]!.getRow(1).values).toEqual([undefined, 'Nummer', 'Betrag']);
  });

  it('lehnt zu große Listen ab, statt Speicher zu verbrauchen', async () => {
    const rows = Array.from({ length: MAX_EXPORT_ROWS + 1 }, (_, i) => ({ nr: i }));
    await expect(buildXlsx(columns, rows)).rejects.toBeInstanceOf(ExportTooLargeError);
  });
});
