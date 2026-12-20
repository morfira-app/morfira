// @vitest-environment node
import { describe, it, expect } from 'vitest';
import {
  dayNumber,
  parseCellDate,
  toDateInputValue,
} from '../features/elements/table/cell-date.js';

/**
 * The one date reader of the table (ADR 0266). Display, header filter and date input hang
 * on it — if it reads wrong, the table filters, shows and edits wrong at the same place.
 */
describe('parseCellDate', () => {
  it('liest Kalendertag und deutsches Datum als denselben Tag der Ortszeit', () => {
    expect(dayNumber(parseCellDate('2018-02-13')!)).toBe(20180213);
    expect(dayNumber(parseCellDate('13.02.2018')!)).toBe(20180213);
    expect(dayNumber(parseCellDate('3.2.2018')!)).toBe(20180203);
  });

  it('liest die Uhrzeit eines deutschen Zeitpunkts mit', () => {
    const d = parseCellDate('13.02.2018 09:30:15')!;
    expect([d.getHours(), d.getMinutes(), d.getSeconds()]).toEqual([9, 30, 15]);
  });

  it('lässt unmögliche Tage nicht in den Folgemonat rollen', () => {
    expect(parseCellDate('31.02.2018')).toBeNull();
    expect(parseCellDate('2018-02-30')).toBeNull();
    expect(parseCellDate('13.02.2018 25:00')).toBeNull();
  });

  it('gibt Zeitstempel und Date-Objekte an die Engine weiter', () => {
    expect(parseCellDate('2026-08-19T09:30:00Z')?.toISOString()).toBe('2026-08-19T09:30:00.000Z');
    const jetzt = new Date();
    expect(parseCellDate(jetzt)).toBe(jetzt);
  });

  it('liefert für Leeres und Unlesbares null', () => {
    for (const v of [null, undefined, '', '  ', 'kein Datum', Number.NaN]) {
      expect(parseCellDate(v)).toBeNull();
    }
  });
});

describe('toDateInputValue', () => {
  it('bringt ein deutsches Datum in die Form des Datumsfelds', () => {
    expect(toDateInputValue('13.02.2018')).toBe('2018-02-13');
    expect(toDateInputValue('2018-02-13')).toBe('2018-02-13');
  });

  it('hält das Jahr vierstellig, damit sich die Jahreszahl zu Ende tippen lässt', () => {
    // The date field reports the intermediate states 0002, 0020, 0202 while “2026” is typed.
    expect(toDateInputValue('0202-11-26')).toBe('0202-11-26');
    expect(toDateInputValue('2026-11-26')).toBe('2026-11-26');
  });

  it('lässt Leeres und Unlesbares stehen', () => {
    expect(toDateInputValue('')).toBe('');
    expect(toDateInputValue('bald')).toBe('bald');
  });
});
