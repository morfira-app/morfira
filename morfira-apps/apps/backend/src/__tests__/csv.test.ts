import { describe, it, expect } from 'vitest';
import { toCsv } from '../services/csv.js';

describe('toCsv', () => {
  const cols = [
    { key: 'id', header: 'ID' },
    { key: 'name', header: 'Name' },
  ];

  it('writes a header row and one row per record (CRLF line endings)', () => {
    const csv = toCsv([{ id: 1, name: 'Alice' }], cols);
    expect(csv).toBe('ID,Name\r\n1,Alice');
  });

  it('quotes and doubles values that contain commas, quotes or newlines', () => {
    const csv = toCsv([{ id: 1, name: 'a,"b"\nc' }], cols);
    expect(csv).toBe('ID,Name\r\n1,"a,""b""\nc"');
  });

  it('renders a date as ISO text — not as a JSON string with quotes', () => {
    const csv = toCsv([{ id: 1, name: new Date('2026-10-06T08:00:00Z') }], cols);
    expect(csv).toBe('ID,Name\r\n1,2026-10-06T08:00:00.000Z');
  });

  it('renders null/undefined as empty and objects as JSON', () => {
    const csv = toCsv([{ id: null, name: { a: 1 } }], cols);
    expect(csv).toBe('ID,Name\r\n,"{""a"":1}"');
  });

  it('respects column order and emits empty for missing keys', () => {
    const csv = toCsv([{ name: 'x' }], [{ key: 'missing', header: 'M' }, { key: 'name', header: 'N' }]);
    expect(csv).toBe('M,N\r\n,x');
  });
});
