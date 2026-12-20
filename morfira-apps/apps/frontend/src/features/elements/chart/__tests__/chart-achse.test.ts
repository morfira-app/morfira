// @vitest-environment node
import { describe, it, expect } from 'vitest';

import {
  achsenBeschriftungen,
  diagrammBeschriftungen,
  feinheitAusDaten,
  parseIso,
} from '../chart-achse.js';

/**
 * Label of the chart axis (ADR 0457, P3).
 *
 * The time series of the AI operations overview stood raw on the axis (`2026-11-13T20:00:00+00:00`). The
 * promise: Only what is **entirely** a time series is formatted — a category never accidentally becomes a
 * date. Values without an offset read as local time; so the expected texts are independent of
 * the time zone of the test machine.
 */

describe('parseIso — streng', () => {
  it('nimmt Datum, Zeitpunkt mit T oder Leerzeichen, mit und ohne Versatz', () => {
    for (const v of [
      '2026-11-13',
      '2026-11-13T20:00:00Z',
      '2026-11-13T20:00:00+00:00',
      '2026-11-13 20:00:00+00',
      '2026-11-13T20:00:00.123+0100',
      '2026-11-13T20:00',
    ]) {
      expect(parseIso(v), v).not.toBeNull();
    }
  });

  it('Fehlalarme bleiben draußen', () => {
    for (const v of [
      '2024',
      '2024-11',
      'Modell 1',
      '13.11.2026',
      '2026-02-31',
      '2026-13-01',
      '2026-11-13T25:00',
      ' ',
      '',
      2024,
      1731528000000,
      null,
      undefined,
    ]) {
      expect(parseIso(v), String(v)).toBeNull();
    }
  });
});

describe('feinheitAusDaten', () => {
  it('alle Mitternacht oder reine Tage ⇒ Datum', () => {
    expect(feinheitAusDaten(['2026-11-12', '2026-11-13'])).toBe('date');
    expect(feinheitAusDaten(['2026-11-12T00:00:00+00:00', '2026-11-13T00:00:00+00:00'])).toBe(
      'date'
    );
  });

  it('Spanne unter zwei Tagen ⇒ Uhrzeit, darüber Datum und Uhrzeit', () => {
    expect(feinheitAusDaten(['2026-11-13T20:00:00Z', '2026-11-14T08:00:00Z'])).toBe('time');
    expect(feinheitAusDaten(['2026-11-10T20:00:00Z', '2026-11-14T08:00:00Z'])).toBe('datetime');
  });

  it('gemischt, Kategorien, Zahlen, leer ⇒ keine (roh)', () => {
    expect(feinheitAusDaten(['2026-11-13T20:00:00Z', 'Modell 1'])).toBeNull();
    expect(feinheitAusDaten(['2024', '2025'])).toBeNull();
    expect(feinheitAusDaten([1, 2, 3])).toBeNull();
    expect(feinheitAusDaten([])).toBeNull();
  });
});

describe('achsenBeschriftungen', () => {
  it('auto: Zeitstempel einer Stunde-Reihe als Uhrzeit — der erste Wert nennt den Tag', () => {
    expect(
      achsenBeschriftungen(['2026-11-13T20:00:00', '2026-11-13T21:00:00'], undefined, 'de')
    ).toEqual(['13.11., 20:00', '21:00']);
  });

  it('auto: Tage als Datum, ohne Verschiebung durch die Zeitzone', () => {
    expect(
      achsenBeschriftungen(['2026-11-13T00:00:00+00:00', '2026-11-14T00:00:00+00:00'], 'auto', 'de')
    ).toEqual(['13.11.2026', '14.11.2026']);
    expect(achsenBeschriftungen(['2026-11-13'], 'auto', 'en-US')).toEqual(['11/13/2026']);
  });

  it('auto: über mehrere Tage Datum und Uhrzeit, kurz', () => {
    const [a] = achsenBeschriftungen(['2026-11-10T20:00:00', '2026-11-14T08:30:00'], 'auto', 'de');
    expect(a).toBe('10.11.26, 20:00');
  });

  it('auto: Kategorien, Jahre, Zahlen und gemischte Reihen bleiben roh', () => {
    expect(achsenBeschriftungen(['2024', '2025'], 'auto', 'de')).toEqual(['2024', '2025']);
    expect(achsenBeschriftungen(['Modell 1', 'Modell 2'], 'auto', 'de')).toEqual([
      'Modell 1',
      'Modell 2',
    ]);
    expect(achsenBeschriftungen([1, 2], 'auto', 'de')).toEqual(['1', '2']);
    expect(achsenBeschriftungen(['2026-11-13T20:00:00Z', 'gestern'], 'auto', 'de')).toEqual([
      '2026-11-13T20:00:00Z',
      'gestern',
    ]);
    expect(achsenBeschriftungen([null, undefined], 'auto', 'de')).toEqual(['', '']);
  });

  it('ausdrücklich: Form fest, Nicht-ISO bleibt roh; none immer roh', () => {
    expect(achsenBeschriftungen(['2026-11-13T20:00:00', 'x'], 'date', 'de')).toEqual([
      '13.11.2026',
      'x',
    ]);
    expect(achsenBeschriftungen(['2026-11-13T20:00:00'], 'time', 'de')).toEqual(['13.11., 20:00']);
    expect(
      achsenBeschriftungen(['2026-11-13T20:00:00', '2026-11-13T21:00:00'], 'time', 'de')
    ).toEqual(['13.11., 20:00', '21:00']);
    expect(achsenBeschriftungen(['2026-11-13T20:00:00'], 'none', 'de')).toEqual([
      '2026-11-13T20:00:00',
    ]);
  });
});

describe('Uhrzeiten über Mitternacht (ADR 0459, Nachtrag zu ADR 0457)', () => {
  // The span is under two days ⇒ time of day. Without the day one read “22:00, 23:00, 00:00, 01:00” —
  // whether that was yesterday or today, the axis did not say.
  const reihe = [
    '2026-11-14T22:00:00',
    '2026-11-14T23:00:00',
    '2026-11-15T00:00:00',
    '2026-11-15T01:00:00',
  ];

  it('die Achse nennt am ersten Wert und an jedem Tageswechsel Datum und Uhrzeit, sonst die Uhrzeit', () => {
    expect(achsenBeschriftungen(reihe, 'auto', 'de')).toEqual([
      '14.11., 22:00',
      '23:00',
      '15.11., 00:00',
      '01:00',
    ]);
  });

  it('der Tooltip nennt bei jedem Zeitpunkt Datum und Uhrzeit', () => {
    expect(diagrammBeschriftungen(reihe, 'auto', 'de').tooltip).toEqual([
      '14.11.26, 22:00',
      '14.11.26, 23:00',
      '15.11.26, 00:00',
      '15.11.26, 01:00',
    ]);
  });

  it('nennt jeden Tageswechsel mit Stelle und Datum — für die Linie, die die Ausdünnung überlebt', () => {
    const b = diagrammBeschriftungen(reihe, 'auto', 'de');
    expect(b.feinheit).toBe('time');
    expect(b.tageswechsel).toEqual([{ index: 2, datum: '15.11.' }]);
    // The line points at the label of this value — it carries the date, so it is unambiguous.
    expect(b.achse[2]).toBe('15.11., 00:00');
    expect(diagrammBeschriftungen(reihe.slice(0, 2), 'auto', 'de').tageswechsel).toEqual([]);
    expect(
      diagrammBeschriftungen(['2026-11-10T20:00:00', '2026-11-14T08:30:00'], 'auto', 'de')
        .tageswechsel
    ).toEqual([]);
  });

  it('über mehrere Tage, als Tage und roh sind Achse und Tooltip gleich', () => {
    for (const [werte, format] of [
      [['2026-11-10T20:00:00', '2026-11-14T08:30:00'], 'auto'],
      [['2026-11-13', '2026-11-14'], 'auto'],
      [['Modell 1', 'Modell 2'], 'auto'],
      [['2026-11-13T20:00:00'], 'none'],
    ] as const) {
      const b = diagrammBeschriftungen(werte, format, 'de');
      expect(b.tooltip, werte.join()).toEqual(b.achse);
    }
  });
});
