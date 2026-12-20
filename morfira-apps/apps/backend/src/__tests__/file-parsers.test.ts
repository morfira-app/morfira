import { describe, it, expect } from 'vitest';
import { parseCsv } from '../services/file-parsers/parsers/csv.js';
import { parseJson } from '../services/file-parsers/parsers/json.js';
import { getFileParser, listFileFormats } from '../services/file-parsers/registry.js';
import { FileParseError } from '../services/file-parsers/types.js';
// Importing the parsers self-registers them in the registry.
import '../services/file-parsers/parsers/csv.js';
import '../services/file-parsers/parsers/json.js';

describe('parseCsv', () => {
  it('uses the header row for field names and one record per line', () => {
    const records = parseCsv('name,age\nAda,42\nGrace,38');
    expect(records).toEqual([
      { data: { name: 'Ada', age: '42' } },
      { data: { name: 'Grace', age: '38' } },
    ]);
  });

  it('handles quoted fields with embedded commas, newlines and escaped quotes', () => {
    const csv = 'name,note\n"Doe, Jane","line1\nline2"\n"He said ""hi""",ok';
    const records = parseCsv(csv);
    expect(records[0]!.data).toEqual({ name: 'Doe, Jane', note: 'line1\nline2' });
    expect(records[1]!.data).toEqual({ name: 'He said "hi"', note: 'ok' });
  });

  it('skips trailing empty lines', () => {
    expect(parseCsv('a\n1\n\n')).toEqual([{ data: { a: '1' } }]);
  });
});

describe('parseJson', () => {
  it('accepts an array of objects', () => {
    expect(parseJson('[{"a":1},{"a":2}]')).toEqual([{ data: { a: 1 } }, { data: { a: 2 } }]);
  });

  it('accepts a { records: [...] } envelope and lifts record_key', () => {
    const records = parseJson('{"records":[{"record_key":"k1","name":"Ada"}]}');
    expect(records).toEqual([{ recordKey: 'k1', data: { name: 'Ada' } }]);
  });

  it('throws on a non-object entry', () => {
    expect(() => parseJson('[1,2,3]')).toThrow();
  });
});

describe('file parser registry', () => {
  it('exposes the registered formats', () => {
    expect(getFileParser('csv')).toBeDefined();
    expect(getFileParser('json')).toBeDefined();
    expect(getFileParser('nope')).toBeUndefined();
    expect(listFileFormats().map((f) => f.format).sort()).toEqual(['csv', 'json']);
  });

  // The UI must know before reading a file whether the content should be base64-encoded.
  it('meldet je Format, ob es binär ist', () => {
    const formats = listFileFormats();
    expect(formats.every((f) => typeof f.binary === 'boolean')).toBe(true);
    expect(formats.find((f) => f.format === 'csv')?.binary).toBe(false);
  });
});

/**
 * The settings of the format (rule 15g: the parser declares them, the dialog renders them).
 *
 * The occasion is the most common import failure of all: a German Excel CSV separates with
 * a semicolon. The parser only knew comma — every row became **one** field, and without any
 * error. An import that succeeds like that is worse than one that fails.
 */
describe('parseCsv (Format-Einstellungen)', () => {
  it('erkennt das Trennzeichen an der Kopfzeile (Vorgabe „auto")', () => {
    expect(parseCsv('name;alter\nAda;42')).toEqual([{ data: { name: 'Ada', alter: '42' } }]);
    expect(parseCsv('name\talter\nAda\t42')).toEqual([{ data: { name: 'Ada', alter: '42' } }]);
    expect(parseCsv('name|alter\nAda|42')).toEqual([{ data: { name: 'Ada', alter: '42' } }]);
  });

  it('zählt beim Raten nur außerhalb von Anführungszeichen', () => {
    // A semicolon in the text must not outvote the comma.
    const csv = '"Meier; Söhne",ort\n"Weber; Co",Bonn';
    expect(parseCsv(csv)[0]!.data).toEqual({ 'Meier; Söhne': 'Weber; Co', ort: 'Bonn' });
  });

  it('nimmt ein ausdrücklich gewähltes Trennzeichen — auch ein freies Zeichen', () => {
    expect(parseCsv('a,b\n1,2', { delimiter: 'semicolon' })).toEqual([{ data: { 'a,b': '1,2' } }]);
    expect(parseCsv('a^b\n1^2', { delimiter: '^' })).toEqual([{ data: { a: '1', b: '2' } }]);
  });

  it('kennt einfache und gar keine Anführungszeichen', () => {
    expect(parseCsv("a,b\n'x,y',2", { quote: 'single' })[0]!.data).toEqual({ a: 'x,y', b: '2' });
    expect(parseCsv('a,b\n"x",2', { quote: 'none' })[0]!.data).toEqual({ a: '"x"', b: '2' });
  });

  it('ohne Kopfzeile heißen die Felder feld_1, feld_2 … — und die erste Zeile ist Daten', () => {
    expect(parseCsv('Ada,42\nGrace,38', { header: false })).toEqual([
      { data: { feld_1: 'Ada', feld_2: '42' } },
      { data: { feld_1: 'Grace', feld_2: '38' } },
    ]);
  });

  it('entfernt Leerraum um Werte, solange „trim" an ist', () => {
    expect(parseCsv('name , alter\n Ada , 42 ')[0]!.data).toEqual({ name: 'Ada', alter: '42' });
    expect(parseCsv('name,alter\n Ada , 42 ', { trim: false })[0]!.data).toEqual({
      name: ' Ada ',
      alter: ' 42 ',
    });
  });
});

describe('parseCsv (Fundstelle im Fehler)', () => {
  it('nennt Zeile, Soll und Ist, wenn eine Zeile mehr Felder hat als die Kopfzeile', () => {
    try {
      parseCsv('a,b\n1,2\n1,2,3');
      throw new Error('sollte werfen');
    } catch (err) {
      const e = err as FileParseError;
      expect(e.code).toBe('row_length');
      expect(e.detail).toMatchObject({ row: 3, expected: 2, actual: 3 });
    }
  });

  it('meldet ein nicht geschlossenes Anführungszeichen statt es zu verschlucken', () => {
    try {
      parseCsv('a,b\n"offen,2');
      throw new Error('sollte werfen');
    } catch (err) {
      expect((err as FileParseError).code).toBe('unterminated_quote');
    }
  });

  it('meldet eine leere Datei und eine namenlose Kopfzeile', () => {
    expect(() => parseCsv('')).toThrow(/no rows/);
    expect(() => parseCsv(',,\n1,2,3')).toThrow(/no field names/);
  });

  it('meldet doppelte Feldnamen — sonst gewänne still die letzte Spalte', () => {
    try {
      parseCsv('a,a\n1,2');
      throw new Error('sollte werfen');
    } catch (err) {
      const e = err as FileParseError;
      expect(e.code).toBe('bad_header');
      expect(e.detail.column).toBe(2);
    }
  });
});

describe('parseJson (Pfad + Fundstelle)', () => {
  it('holt das Array aus einer tieferen Stelle', () => {
    const text = '{"data":{"items":[{"a":1}]}}';
    expect(parseJson(text, { path: 'data.items' })).toEqual([{ data: { a: 1 } }]);
  });

  it('meldet einen Pfad, den es nicht gibt', () => {
    try {
      parseJson('{"data":{}}', { path: 'data.items' });
      throw new Error('sollte werfen');
    } catch (err) {
      expect((err as FileParseError).code).toBe('bad_structure');
    }
  });

  it('reicht die Fundstelle der Laufzeit bei kaputtem JSON durch', () => {
    try {
      parseJson('{"a":');
      throw new Error('sollte werfen');
    } catch (err) {
      const e = err as FileParseError;
      expect(e.code).toBe('unreadable');
      expect(e.detail.context).toBeTruthy();
    }
  });

  it('nennt die Zeilennummer eines Eintrags, der kein Objekt ist', () => {
    try {
      parseJson('[{"a":1},5]');
      throw new Error('sollte werfen');
    } catch (err) {
      expect((err as FileParseError).detail.row).toBe(2);
    }
  });
});

describe('file parser registry (Optionen)', () => {
  it('liefert die Einstellungen je Format mit — die Oberfläche baut ihre Felder daraus', () => {
    const csv = listFileFormats().find((f) => f.format === 'csv');
    expect(csv?.options.map((o) => o.key)).toEqual(['delimiter', 'quote', 'header', 'trim']);
    const delimiter = csv?.options.find((o) => o.key === 'delimiter');
    expect(delimiter?.type).toBe('select');
    expect(delimiter?.default).toBe('auto');
    expect(delimiter?.choices).toContain('semicolon');
    expect(delimiter?.allowCustom).toBe(true);
  });

  it('jede Option nennt Schlüssel und Eingabeart — sonst kann der Dialog sie nicht rendern', () => {
    for (const format of listFileFormats()) {
      for (const option of format.options) {
        expect(option.key).toMatch(/^[a-zA-Z][a-zA-Z0-9_]*$/);
        expect(['select', 'text', 'boolean', 'number']).toContain(option.type);
        if (option.type === 'select') expect(option.choices?.length).toBeGreaterThan(0);
      }
    }
  });
});
