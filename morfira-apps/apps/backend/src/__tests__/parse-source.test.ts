import { describe, it, expect } from 'vitest';
import {
  parseSourceFromValue,
  parseSourceToRows,
  seedRecordsToRows,
  toParserInput,
} from '../services/file-parsers/parse-source.js';

/**
 * The conversion between the shapes in which file contents travel through a flow — the
 * place where the chain “file arrives → is read” used to break: `load_resource` stores an
 * object, the parser seam wants a string, and a binary format wants it base64-encoded.
 */
describe('parseSourceFromValue', () => {
  it('nimmt eine Zeichenkette als Inhalt', () => {
    expect(parseSourceFromValue('name,age\nAda,42')).toEqual({
      kind: 'text',
      text: 'name,age\nAda,42',
    });
  });

  it('nimmt das { base64 }-Objekt aus load_resource', () => {
    const source = parseSourceFromValue({ base64: Buffer.from('hi').toString('base64') });
    expect(source).toEqual({ kind: 'bytes', bytes: Buffer.from('hi') });
  });

  it('weist alles zurück, was weder Inhalt noch Bytes ist', () => {
    expect(parseSourceFromValue(42)).toBeNull();
    expect(parseSourceFromValue(null)).toBeNull();
    expect(parseSourceFromValue({ mimeType: 'text/csv' })).toBeNull();
  });
});

describe('toParserInput', () => {
  it('reicht Bytes eines Textformats als UTF-8 weiter', () => {
    const bytes = Buffer.from('name\nAda', 'utf8');
    expect(toParserInput('csv', { kind: 'bytes', bytes })).toBe('name\nAda');
  });

  it('reicht Bytes eines Binärformats base64-kodiert weiter', () => {
    const bytes = Buffer.from([0x50, 0x4b, 0x03, 0x04]);
    expect(toParserInput('xlsx', { kind: 'bytes', bytes })).toBe(bytes.toString('base64'));
  });

  it('lässt eine Zeichenkette unangetastet — sie folgt bereits der Konvention', () => {
    expect(toParserInput('xlsx', { kind: 'text', text: 'UEsDBA==' })).toBe('UEsDBA==');
  });

  it('nennt ein unbekanntes Format beim Namen', () => {
    expect(() => toParserInput('gedcom', { kind: 'text', text: '' })).toThrow(/gedcom/);
  });
});

describe('parseSourceToRows', () => {
  it('liest eine CSV aus Bytes — der Weg von load_resource zu Zeilen', async () => {
    const bytes = Buffer.from('name,age\nAda,42\nGrace,38', 'utf8');
    const rows = seedRecordsToRows(await parseSourceToRows('csv', { kind: 'bytes', bytes }));
    expect(rows).toEqual([
      { name: 'Ada', age: '42' },
      { name: 'Grace', age: '38' },
    ]);
  });

  it('reicht die deklarierten Einstellungen durch — eine kopflose Datei braucht sie', async () => {
    const text = 'Ada,42\nGrace,38';

    // Without a value the parser's default applies: first row = column names. The first data row
    // silently becomes the header row — the case that a step without `options` could not fix.
    const asHeader = seedRecordsToRows(await parseSourceToRows('csv', { kind: 'text', text }));
    expect(asHeader).toEqual([{ Ada: 'Grace', '42': '38' }]);

    const headless = seedRecordsToRows(
      await parseSourceToRows('csv', { kind: 'text', text }, { header: false })
    );
    expect(headless).toEqual([
      { feld_1: 'Ada', feld_2: '42' },
      { feld_1: 'Grace', feld_2: '38' },
    ]);
  });
});

describe('seedRecordsToRows', () => {
  it('reicht die Daten flach weiter', () => {
    expect(seedRecordsToRows([{ data: { a: 1 } }])).toEqual([{ a: 1 }]);
  });

  it('rettet den Schlüssel, den der JSON-Parser aus den Daten hebt', () => {
    expect(seedRecordsToRows([{ recordKey: 'k1', data: { name: 'Ada' } }])).toEqual([
      { record_key: 'k1', name: 'Ada' },
    ]);
  });
});
