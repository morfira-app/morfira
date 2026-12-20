import { describe, it, expect } from 'vitest';

import {
  coerceLocalValue,
  coercionRate,
  COERCION_THRESHOLD,
  parseLocalDate,
  parseLocalDatetime,
  parseLocalNumber,
  suggestSourceFormat,
} from '../services/records/locale-coerce.js';

/**
 * Transformation of localized values on import (ADR 0079).
 *
 * The detection had always been there, the consequence was missing: “1.234,56 €” ended up as text,
 * and so the column was neither computable nor sortable. These guards record what the transformation
 * can do, and above all where it does **nothing** instead of guessing.
 */

describe('parseLocalNumber', () => {
  it('liest deutsche Zahlen mit Tausenderpunkt, Komma und Währung', () => {
    expect(parseLocalNumber('1.234,56 €')).toBe(1234.56);
    expect(parseLocalNumber('1.234,56')).toBe(1234.56);
    expect(parseLocalNumber('42')).toBe(42);
    expect(parseLocalNumber('0,5 %')).toBe(0.5);
    expect(parseLocalNumber('1.000.000,00 EUR')).toBe(1000000);
  });

  it('liest die Klammer-Schreibweise der Buchhaltung als negativ', () => {
    // In spike V1 this case was the cause of EVERY SINGLE rejected value: without it, the transformation
    // eats exactly the reversal rows of an invoice journal.
    expect(parseLocalNumber('(1.250,00)')).toBe(-1250);
    expect(parseLocalNumber('(42,50 €)')).toBe(-42.5);
  });

  it('gibt null für alles, was keine Zahl ist — statt zu raten', () => {
    expect(parseLocalNumber('sofort')).toBeNull();
    expect(parseLocalNumber('12,34,56')).toBeNull();
    expect(parseLocalNumber('')).toBeNull();
    expect(parseLocalNumber(null)).toBeNull();
  });
});

describe('parseLocalDate', () => {
  it('formt TT.MM.JJJJ nach ISO um', () => {
    expect(parseLocalDate('15.03.2026')).toBe('2026-03-15');
    expect(parseLocalDate('3.7.2026')).toBe('2026-07-03');
    expect(parseLocalDate('3/7/2026')).toBe('2026-07-03');
  });

  it('ergänzt zweistellige Jahre an der 70er-Grenze', () => {
    // Convention as in POSIX: joining in 1989 is plausible, 2089 is not.
    expect(parseLocalDate('01.01.26')).toBe('2026-01-01');
    expect(parseLocalDate('01.01.89')).toBe('1989-01-01');
  });

  it('weist einen Tag ab, den es nicht gibt — statt ihn stillschweigend zu verschieben', () => {
    // `new Date(2026, 1, 31)` yields March 3. A made-up value in the data is worse than a rejected row.
    expect(parseLocalDate('31.02.2026')).toBeNull();
    expect(parseLocalDate('32.01.2026')).toBeNull();
    expect(parseLocalDate('01.13.2026')).toBeNull();
  });
});

describe('parseLocalDatetime', () => {
  it('formt Datum mit Uhrzeit um — als Ortszeit mit Versatz (Befund V2-B2)', () => {
    expect(parseLocalDatetime('03.07.2026 14:30')).toBe('2026-07-03T14:30:00+02:00');
    expect(parseLocalDatetime('03.07.2026 14:30:45')).toBe('2026-07-03T14:30:45+02:00');
    expect(parseLocalDatetime('03.01.2026 14:30'), 'Winterzeit').toBe('2026-01-03T14:30:00+01:00');
  });

  it('meint denselben Zeitpunkt wie eine Uhr in Berlin', () => {
    expect(new Date(parseLocalDatetime('21.10.2026 14:30')!).toISOString()).toBe(
      '2026-10-21T12:30:00.000Z'
    );
    expect(new Date(parseLocalDatetime('21.12.2026 14:30')!).toISOString()).toBe(
      '2026-12-21T13:30:00.000Z'
    );
  });

  it('liest die Stunden der Zeitumstellung eindeutig', () => {
    // Doppelte Stunde (25.10., 02:00–03:00 zweimal): Winterzeit.
    expect(parseLocalDatetime('25.10.2026 02:30')).toBe('2026-10-25T02:30:00+01:00');
    // Gap (03/29, 02:00–03:00 does not exist): like a clock set forward, that is 03:30 daylight time.
    expect(new Date(parseLocalDatetime('29.03.2026 02:30')!).toISOString()).toBe(
      '2026-03-29T01:30:00.000Z'
    );
    expect(parseLocalDatetime('29.03.2026 03:30')).toBe('2026-03-29T03:30:00+02:00');
  });

  it('weist unmögliche Uhrzeiten ab', () => {
    expect(parseLocalDatetime('03.07.2026 25:00')).toBeNull();
    expect(parseLocalDatetime('03.07.2026 12:61')).toBeNull();
  });
});

describe('coerceLocalValue', () => {
  it('lässt leere Werte leer — eine leere Zelle ist kein Formatfehler', () => {
    expect(coerceLocalValue('', 'de-number')).toEqual({ ok: true, value: '' });
    expect(coerceLocalValue(null, 'de-date')).toEqual({ ok: true, value: null });
    expect(coerceLocalValue('   ', 'de-number')).toEqual({ ok: true, value: '   ' });
  });

  it('reicht bei `none` unverändert durch', () => {
    expect(coerceLocalValue('1.234,56', 'none')).toEqual({ ok: true, value: '1.234,56' });
  });

  it('meldet den Fehlschlag, statt einen Ersatzwert zu erfinden', () => {
    expect(coerceLocalValue('sofort', 'de-date')).toEqual({ ok: false });
  });
});

describe('suggestSourceFormat', () => {
  it('schlägt die Zahl-Umformung vor, wenn die Spalte sie trägt', () => {
    const werte = Array.from({ length: 50 }, (_, i) => `${i}.${String(i).padStart(3, '0')},50 €`);
    expect(suggestSourceFormat(werte)).toBe('de-number');
  });

  it('schlägt NICHTS vor, wenn zu viele Werte nicht passen', () => {
    // Exactly the case from spike V1: “Zahlungsziel” (payment term) with dates and the word “sofort”
    // (immediately) in between reached 89%, below the threshold, so it stays text. Without this
    // protection the transformation eats every eleventh row.
    const werte = [...Array.from({ length: 89 }, () => '01.01.2026'), ...Array(11).fill('sofort')];
    expect(coercionRate(werte, 'de-date')).toBeLessThan(COERCION_THRESHOLD);
    expect(suggestSourceFormat(werte)).toBe('none');
  });

  it('erkennt Datum mit Uhrzeit vor reinem Datum', () => {
    // Order is intentional: `de-date` would already match on the date half and lose the time.
    const werte = Array.from(
      { length: 20 },
      (_, i) => `0${(i % 9) + 1}.03.2026 08:${i % 60 < 10 ? '0' : ''}${i % 60}`
    );
    expect(suggestSourceFormat(werte)).toBe('de-datetime');
  });

  it('schlägt für eine leere Spalte nichts vor', () => {
    expect(suggestSourceFormat(['', null, undefined])).toBe('none');
  });
});
