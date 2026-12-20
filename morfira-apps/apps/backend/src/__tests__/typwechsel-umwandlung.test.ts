import { describe, expect, it } from 'vitest';
import {
  analyseConversion,
  chosenOutcome,
  conversionReadings,
  convertValue,
  parseNumberText,
  type ColumnKind,
} from '../services/records/type-conversion.js';
import { parseLocalNumber } from '../services/records/locale-coerce.js';

/**
 * A type change converts instead of emptying (ADR 0267). Occasion: a text column “gekauft” (bought) with 840
 * values like `03.08.2014` — the switch to “Datum” (date) would have emptied every single one, because only
 * `2014-08-03` counted as a date.
 */

const conv = (v: string, from: ColumnKind, to: ColumnKind, r: Parameters<typeof convertValue>[3]) =>
  convertValue(v, from, to, r);

describe('Text → Datum', () => {
  it.each([
    ['03.08.2014', '2014-08-03'],
    ['3.8.2014', '2014-08-03'],
    ['03.08.14', '2014-08-03'],
    ['03.08.89', '1989-08-03'],
    ['2014-08-03', '2014-08-03'],
    ['2014/08/03', '2014-08-03'],
    ['20140803', '2014-08-03'],
    ['  03.08.2014 ', '2014-08-03'],
    ['03.08.2014 14:30', '2014-08-03'],
    ['2014-08-03T23:30:00Z', '2014-08-03'],
    ['3. August 2014', '2014-08-03'],
    ['3. Aug. 2014', '2014-08-03'],
    ['3 März 2014', '2014-03-03'],
    ['August 3, 2014', '2014-08-03'],
    ['31/12/2026', '2026-12-31'],
  ])('%s → %s', (v, want) => {
    expect(conv(v, 'text', 'date', 'dmy')).toBe(want);
  });

  it.each([
    '31.02.2014',
    '32.01.2014',
    '00.01.2014',
    'gestern',
    '840',
    '',
    '2014-13-01',
    'Foo 3, 2014',
  ])('unmöglich oder kein Datum: %s', (v) => {
    expect(conv(v, 'text', 'date', 'dmy')).toBeNull();
  });

  it('Schrägstrich: die Lesart entscheidet, die Punkt-Schreibweise nie', () => {
    expect(conv('03/04/2014', 'text', 'date', 'dmy')).toBe('2014-04-03');
    expect(conv('03/04/2014', 'text', 'date', 'mdy')).toBe('2014-03-04');
    expect(conv('03.04.2014', 'text', 'date', 'mdy')).toBe('2014-04-03');
    expect(conv('12/31/2026', 'text', 'date', 'dmy')).toBeNull();
    expect(conv('12/31/2026', 'text', 'date', 'mdy')).toBe('2026-12-31');
  });
});

describe('Text → Zeitpunkt', () => {
  it('ohne Versatz Ortszeit, mit Versatz unverändert, ohne Uhrzeit Mitternacht', () => {
    expect(conv('03.08.2014 14:30', 'text', 'timestamptz', 'dmy')).toBe('2014-08-03 14:30:00');
    expect(conv('03.08.2014 14:30 Uhr', 'text', 'timestamptz', 'dmy')).toBe('2014-08-03 14:30:00');
    expect(conv('2014-08-03T14:30:05.25+0200', 'text', 'timestamptz', 'dmy')).toBe(
      '2014-08-03 14:30:05.25+02:00'
    );
    expect(conv('2014-08-03T12:30:00Z', 'text', 'timestamptz', 'dmy')).toBe('2014-08-03 12:30:00Z');
    expect(conv('03.08.2014', 'text', 'timestamptz', 'dmy')).toBe('2014-08-03 00:00:00');
    expect(conv('03.08.2014 25:00', 'text', 'timestamptz', 'dmy')).toBeNull();
  });
});

describe('Text → Zahl', () => {
  it.each([
    ['1.234,56', 'de', '1234.56'],
    ['1234,5', 'de', '1234.5'],
    ['-12,5', 'de', '-12.5'],
    ['(1.250,00)', 'de', '-1250.00'],
    ['12,50 €', 'de', '12.50'],
    ['€ 12,50', 'de', '12.50'],
    ['15 %', 'de', '15'],
    ['1.000', 'de', '1000'],
    ['1.000', 'en', '1.000'],
    ['1,234.56', 'en', '1234.56'],
    ['1.5', 'en', '1.5'],
    ['.5', 'en', '.5'],
    ['1e3', 'en', '1e3'],
    ['$1,200', 'en', '1200'],
    ['12345678901234567890,12', 'de', '12345678901234567890.12'],
  ] as const)('%s (%s) → %s', (v, r, want) => {
    expect(conv(v, 'text', 'numeric', r)).toBe(want);
  });

  it.each([
    ['1.5', 'de'],
    ['1,5', 'en'],
    ['1.23.4', 'de'],
    ['zwölf', 'de'],
    ['12,5,5', 'de'],
  ] as const)('passt nicht: %s (%s)', (v, r) => {
    expect(conv(v, 'text', 'numeric', r)).toBeNull();
  });

  it('`de` liest wie der Import (`parseLocalNumber`, ADR 0079)', () => {
    for (const v of ['1.234,56', '12', '-3,5', '(1.250,00)', '12,50 €', '7 %', '1.5', 'x']) {
      const a = parseNumberText(v, 'de');
      const b = parseLocalNumber(v);
      expect(a === null ? null : Number(a)).toBe(b);
    }
  });
});

describe('Text → Ja/Nein', () => {
  it.each([
    ['ja', 'true'],
    ['Nein', 'false'],
    ['x', 'true'],
    ['✓', 'true'],
    ['J', 'true'],
    ['aus', 'false'],
    ['1', 'true'],
    ['false', 'false'],
  ])('%s → %s', (v, want) => {
    expect(conv(v, 'text', 'boolean', null)).toBe(want);
  });
  it('vielleicht ist keins', () => {
    expect(conv('vielleicht', 'text', 'boolean', null)).toBeNull();
  });
});

describe('zwischen getypten Spalten', () => {
  it('Ja/Nein ↔ Zahl', () => {
    expect(conv('true', 'boolean', 'numeric', null)).toBe('1');
    expect(conv('false', 'boolean', 'numeric', null)).toBe('0');
    expect(conv('0', 'numeric', 'boolean', null)).toBe('false');
    expect(conv('1.00', 'numeric', 'boolean', null)).toBe('true');
    expect(conv('2', 'numeric', 'boolean', null)).toBeNull();
  });

  it('Zeitpunkt → Tag der Ortszeit, Tag → Mitternacht', () => {
    // 23:30 UTC in summer is 01:30 the next day here.
    expect(conv('2014-08-03T23:30:00.000000Z', 'timestamptz', 'date', null)).toBe('2014-08-04');
    expect(conv('2014-01-03T22:30:00.000000Z', 'timestamptz', 'date', null)).toBe('2014-01-03');
    expect(conv('2014-08-03', 'date', 'timestamptz', null)).toBe('2014-08-03 00:00:00');
  });

  it('Datum und Zahl haben nichts gemeinsam', () => {
    expect(conv('2014-08-03', 'date', 'numeric', null)).toBeNull();
    expect(conv('12', 'numeric', 'date', null)).toBeNull();
  });

  it('in einen Text: Maschinenform oder deutsch', () => {
    expect(conv('2014-08-03', 'date', 'text', 'iso')).toBe('2014-08-03');
    expect(conv('2014-08-03', 'date', 'text', 'de')).toBe('03.08.2014');
    expect(conv('1234567.50', 'numeric', 'text', 'de')).toBe('1.234.567,50');
    expect(conv('-12', 'numeric', 'text', 'de')).toBe('-12');
    expect(conv('true', 'boolean', 'text', 'de')).toBe('ja');
    expect(conv('2014-08-03T12:30:00.000000Z', 'timestamptz', 'text', 'iso')).toBe(
      '2014-08-03T14:30:00+02:00'
    );
    expect(conv('2014-08-03T12:30:15.000000Z', 'timestamptz', 'text', 'de')).toBe(
      '03.08.2014 14:30:15'
    );
    expect(conv('2014-01-03T12:30:00.000000Z', 'timestamptz', 'text', 'de')).toBe(
      '03.01.2014 13:30'
    );
  });
});

describe('Lesarten je Typpaar', () => {
  it('nur dort, wo eine Schreibweise zwei Bedeutungen haben kann', () => {
    expect(conversionReadings('text', 'numeric')).toEqual(['de', 'en']);
    expect(conversionReadings('text', 'date')).toEqual(['dmy', 'mdy']);
    expect(conversionReadings('text', 'timestamptz')).toEqual(['dmy', 'mdy']);
    expect(conversionReadings('date', 'text')).toEqual(['iso', 'de']);
    expect(conversionReadings('text', 'boolean')).toEqual([]);
    expect(conversionReadings('boolean', 'numeric')).toEqual([]);
  });
});

describe('Messen und Empfehlen', () => {
  it('der Fall aus dem Alltag: deutsche Datumsangaben, kein Verlust', () => {
    const a = analyseConversion(
      [
        { value: '03.08.2014', count: 3 },
        { value: '17.11.2019', count: 2 },
        { value: '', count: 4 },
      ],
      'text',
      'date'
    );
    expect(a.recommended).toBe('dmy');
    expect(a.ambiguous).toBe(false);
    expect(a.emptied).toBe(4);
    const dmy = a.outcomes.find((o) => o.reading === 'dmy')!;
    expect(dmy).toMatchObject({ converted: 5, lost: 0 });
    expect(dmy.mapping.get('03.08.2014')).toBe('2014-08-03');
  });

  it('die Lesart mit den wenigsten Verlusten gewinnt', () => {
    const a = analyseConversion(
      [
        { value: '12/31/2026', count: 1 },
        { value: '01/02/2026', count: 1 },
      ],
      'text',
      'date'
    );
    expect(a.recommended).toBe('mdy');
    expect(a.ambiguous).toBe(false);
    expect(a.outcomes.find((o) => o.reading === 'dmy')!.failures).toEqual([
      { value: '12/31/2026', count: 1 },
    ]);
  });

  it('gleich viele, aber verschieden gelesen: mehrdeutig, Beispiele zeigen den Unterschied', () => {
    const a = analyseConversion(
      [
        { value: '7', count: 9 },
        { value: '1.234', count: 1 },
      ],
      'text',
      'numeric'
    );
    expect(a.ambiguous).toBe(true);
    // Tie: `en` keeps the previous behavior (the database read `1.234` as 1.234).
    expect(a.recommended).toBe('en');
    expect(a.outcomes.find((o) => o.reading === 'de')!.samples[0]).toEqual({
      value: '1.234',
      result: '1234',
    });
  });

  it('ein Ausgabeformat ist keine Mehrdeutigkeit', () => {
    const a = analyseConversion([{ value: '2014-08-03', count: 1 }], 'date', 'text');
    expect(a.ambiguous).toBe(false);
    expect(a.recommended).toBe('iso');
  });

  it('gewählte Lesart wird geprüft; ohne Wahl die empfohlene', () => {
    const a = analyseConversion([{ value: '03/04/2014', count: 1 }], 'text', 'date');
    expect(chosenOutcome(a, undefined)).toMatchObject({ reading: 'dmy' });
    expect(chosenOutcome(a, 'mdy')).toMatchObject({ reading: 'mdy' });
    expect(chosenOutcome(a, 'de')).toEqual({ invalid: 'de' });
    const b = analyseConversion([{ value: 'ja', count: 1 }], 'text', 'boolean');
    expect(chosenOutcome(b, 'de')).toMatchObject({ reading: null, converted: 1 });
  });
});
