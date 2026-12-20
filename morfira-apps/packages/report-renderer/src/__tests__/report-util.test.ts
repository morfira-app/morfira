import { describe, it, expect } from 'vitest';
import {
  aggregateColumn,
  cellText,
  chartPoints,
  formatCell,
  hasSummary,
  niceMax,
  pdfPageSize,
  qrLayout,
  selectRows,
  tableColumns,
} from '../report-util.js';

describe('report-util', () => {
  it('maps page sizes to react-pdf strings', () => {
    expect(pdfPageSize('A4')).toBe('A4');
    expect(pdfPageSize('Letter')).toBe('LETTER');
  });

  it('selects rows by block id, defaulting to []', () => {
    const data = { b1: [{ a: 1 }], b2: [] };
    expect(selectRows(data, { id: 'b1' })).toEqual([{ a: 1 }]);
    expect(selectRows(data, { id: 'missing' })).toEqual([]);
  });

  it('uses explicit columns when present', () => {
    const cols = [
      {
        field: 'name',
        header: 'Name',
        align: 'left' as const,
        format: 'text' as const,
        summary: 'none' as const,
      },
    ];
    expect(tableColumns({ columns: cols }, [{ name: 'x', extra: 1 }])).toEqual(cols);
  });

  it('infers columns from the first row when none configured', () => {
    const inferred = tableColumns({ columns: [] }, [{ id: 1, name: 'x' }]);
    expect(inferred.map((c) => c.field)).toEqual(['id', 'name']);
    expect(inferred[0]?.align).toBe('left');
  });

  it('returns no inferred columns for empty rows', () => {
    expect(tableColumns({ columns: [] }, [])).toEqual([]);
  });

  it('stringifies cell values safely', () => {
    expect(cellText(null)).toBe('');
    expect(cellText(undefined)).toBe('');
    expect(cellText(42)).toBe('42');
    expect(cellText({ a: 1 })).toBe('{"a":1}');
  });

  it('formats cells per format (number/currency/date), falling back to text', () => {
    expect(formatCell('', 'number')).toBe('');
    expect(formatCell(1234.5, 'number', 'de')).toContain('1');
    expect(formatCell(10, 'currency', 'de')).toContain('€');
    expect(formatCell('not-a-number', 'number')).toBe('not-a-number');
    expect(formatCell('2024-01-15', 'date', 'de')).toContain('2024');
    expect(formatCell('hello', 'text')).toBe('hello');
  });

  it('aggregates a column for the summary row', () => {
    const rows = [{ n: 10 }, { n: 20 }, { n: 'x' }];
    expect(aggregateColumn(rows, 'n', 'none')).toBeNull();
    expect(aggregateColumn(rows, 'n', 'count')).toBe(3);
    expect(aggregateColumn(rows, 'n', 'sum')).toBe(30);
    expect(aggregateColumn(rows, 'n', 'avg')).toBe(15);
  });

  it('detects whether a table needs a summary row', () => {
    const col = { field: 'n', header: '', align: 'left' as const, format: 'number' as const };
    expect(hasSummary({ showSummary: false, columns: [{ ...col, summary: 'sum' }] })).toBe(false);
    expect(hasSummary({ showSummary: true, columns: [{ ...col, summary: 'none' }] })).toBe(false);
    expect(hasSummary({ showSummary: true, columns: [{ ...col, summary: 'sum' }] })).toBe(true);
  });

  it('maps rows to chart points and computes a nice axis max', () => {
    const pts = chartPoints(
      [
        { label: 'A', value: 3 },
        { label: 'B', value: 'x' },
      ],
      'label',
      'value'
    );
    expect(pts).toEqual([
      { label: 'A', value: 3 },
      { label: 'B', value: 0 },
    ]);
    expect(niceMax(0)).toBe(1);
    expect(niceMax(7)).toBe(10);
    expect(niceMax(45)).toBe(50);
  });

  it('encodes a QR layout (size > 0, dark rectangles within bounds)', () => {
    const qr = qrLayout('https://example.com');
    expect(qr.size).toBeGreaterThan(0);
    expect(qr.rects.length).toBeGreaterThan(0);
    expect(qr.rects.every((r) => r.x + r.w <= qr.size && r.y < qr.size)).toBe(true);
  });
});
