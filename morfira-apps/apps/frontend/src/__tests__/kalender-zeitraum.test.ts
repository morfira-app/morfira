// @vitest-environment node
import { describe, it, expect } from 'vitest';

import {
  buildMonthGrid,
  calendarItems,
  isFreeColumn,
  layoutWeeks,
  normalizeWorkdays,
  type CalendarItem,
} from '../features/elements/calendar/calendar-grid.js';

/**
 * ADR 0301 — an appointment with an end is **one** bar, not one chip per day.
 *
 * Occasion (roofer demo D24): The calendar only knew one date field. Scheduling rebuilt
 * multi-day jobs via `generate_series` as one row per day — n chips, Saturday and
 * Sunday included. These tests pin down the pure computation: pieces per week, lanes,
 * free days, and that nothing gets lost.
 *
 * The basis is October 2026: the 1st is a Thursday, the grid starts Monday, 28.09.
 */

const OKTOBER = buildMonthGrid(2026, 9);
const termin = (start: string, end: string, t = start): CalendarItem => ({
  row: { t },
  start,
  end,
});
const lege = (items: CalendarItem[], workdays: number[] | null = null, maxLanes = 3) =>
  layoutWeeks(OKTOBER, items, { workdays, maxLanes });
const kurz = (s: { week: number; col: number; span: number; lane: number }) =>
  `W${s.week} c${s.col}+${s.span} L${s.lane}`;

describe('calendarItems — aus Zeilen werden Termine', () => {
  it('ohne Endespalte eintägig, wie bisher', () => {
    expect(calendarItems([{ d: '2026-10-12' }], 'd')).toEqual([
      { row: { d: '2026-10-12' }, start: '2026-10-12', end: '2026-10-12' },
    ]);
  });

  it('mit Ende ein Zeitraum; leeres Ende eintägig', () => {
    const [a, b] = calendarItems(
      [
        { d: '2026-10-12', e: '2026-10-14' },
        { d: '2026-10-12', e: '' },
      ],
      'd',
      'e'
    );
    expect([a?.start, a?.end]).toEqual(['2026-10-12', '2026-10-14']);
    expect([b?.start, b?.end]).toEqual(['2026-10-12', '2026-10-12']);
  });

  it('ein Ende vor dem Beginn verschweigt den Termin nicht — er steht eintägig am Beginn', () => {
    const [a] = calendarItems([{ d: '2026-10-14', e: '2026-10-12' }], 'd', 'e');
    expect([a?.start, a?.end]).toEqual(['2026-10-14', '2026-10-14']);
  });

  it('Ende als Zeitpunkt zählt nach Ortszeit', () => {
    const vorher = process.env['TZ'];
    process.env['TZ'] = 'Europe/Berlin';
    try {
      // 22:30 UTC = 00:30 CEST on the 14th
      const [a] = calendarItems([{ d: '2026-10-12', e: '2026-10-13T22:30:00Z' }], 'd', 'e');
      expect(a?.end).toBe('2026-10-14');
    } finally {
      if (vorher === undefined) delete process.env['TZ'];
      else process.env['TZ'] = vorher;
    }
  });
});

describe('layoutWeeks — Stücke je Woche', () => {
  it('Mo–Mi ist ein Stück über drei Spalten', () => {
    const { segments } = lege([termin('2026-10-12', '2026-10-14')]);
    expect(segments.map(kurz)).toEqual(['W2 c0+3 L0']);
    expect(segments[0]).toMatchObject({ continuesBefore: false, continuesAfter: false });
  });

  it('über das Wochenende in die nächste Woche: zwei Stücke, die aneinander anschließen', () => {
    const { segments } = lege([termin('2026-10-16', '2026-10-20')]);
    expect(segments.map(kurz)).toEqual(['W2 c4+3 L0', 'W3 c0+2 L0']);
    expect(segments.map((s) => [s.continuesBefore, s.continuesAfter])).toEqual([
      [false, true],
      [true, false],
    ]);
  });

  it('am Rand des Rasters: Beginn vor dem sichtbaren Monat wird als Fortsetzung gezeichnet', () => {
    const { segments } = lege([termin('2026-09-20', '2026-10-02')]);
    expect(segments.map(kurz)).toEqual(['W0 c0+5 L0']);
    expect(segments[0]).toMatchObject({ continuesBefore: true, continuesAfter: false });
  });

  it('ein Termin außerhalb des Rasters erscheint nicht', () => {
    expect(lege([termin('2026-12-01', '2026-12-03')]).segments).toEqual([]);
  });

  it('ein eintägiger Termin bleibt ein Stück mit einer Spalte', () => {
    expect(lege([termin('2026-10-15', '2026-10-15')]).segments.map(kurz)).toEqual(['W2 c3+1 L0']);
  });
});

describe('layoutWeeks — Spuren', () => {
  it('überlappende Termine teilen sich keine Spur, getrennte schon', () => {
    const { segments } = lege([
      termin('2026-10-12', '2026-10-14', 'a'),
      termin('2026-10-13', '2026-10-15', 'b'),
      termin('2026-10-16', '2026-10-16', 'c'),
    ]);
    const spur = Object.fromEntries(segments.map((s) => [s.item.row['t'], s.lane]));
    expect(spur).toEqual({ a: 0, b: 1, c: 0 });
  });

  it('der längere Termin bekommt bei gleichem Beginn die obere Spur', () => {
    const { segments } = lege([
      termin('2026-10-12', '2026-10-12', 'kurz'),
      termin('2026-10-12', '2026-10-16', 'lang'),
    ]);
    expect(segments.find((s) => s.item.row['t'] === 'lang')?.lane).toBe(0);
  });

  it('mehr als drei an einem Tag: drei sichtbar, der Rest zählt als „+N" an genau seinen Tagen', () => {
    const { segments, hidden } = lege([
      termin('2026-10-13', '2026-10-13', 'a'),
      termin('2026-10-13', '2026-10-13', 'b'),
      termin('2026-10-13', '2026-10-13', 'c'),
      termin('2026-10-13', '2026-10-14', 'd'),
      termin('2026-10-12', '2026-10-14', 'e'),
    ]);
    expect(segments).toHaveLength(3);
    // The ranges (earlier start, longer) are on top; two single-day appointments on the 13th are hidden.
    expect(segments.map((s) => s.item.row['t'])).toEqual(['e', 'd', 'a']);
    expect(Object.fromEntries(hidden)).toEqual({ '2026-10-13': 2 });
  });

  it('ein verdeckter Zeitraum zählt an jedem seiner Tage', () => {
    const { hidden } = lege(
      [termin('2026-10-12', '2026-10-16', 'a'), termin('2026-10-13', '2026-10-14', 'b')],
      null,
      1
    );
    expect(Object.fromEntries(hidden)).toEqual({ '2026-10-13': 1, '2026-10-14': 1 });
  });
});

describe('Arbeitstage', () => {
  it('Mo–Fr spart Samstag und Sonntag aus — der Balken läuft nicht über das Wochenende', () => {
    const { segments } = lege([termin('2026-10-16', '2026-10-20')], [1, 2, 3, 4, 5]);
    expect(segments.map(kurz)).toEqual(['W2 c4+1 L0', 'W3 c0+2 L0']);
    expect(segments[0]).toMatchObject({ continuesAfter: true });
    expect(segments[1]).toMatchObject({ continuesBefore: true });
  });

  it('ein freier Tag mitten in der Woche teilt den Balken; beide Stücke behalten ihre Spur', () => {
    const { segments } = lege(
      [termin('2026-10-12', '2026-10-13', 'oben'), termin('2026-10-12', '2026-10-16', 'lang')],
      [1, 2, 3, 5]
    );
    const lang = segments.filter((s) => s.item.row['t'] === 'lang');
    expect(lang.map(kurz)).toEqual(['W2 c0+3 L0', 'W2 c4+1 L0']);
  });

  it('ein Termin nur an freien Tagen bleibt sichtbar', () => {
    const { segments } = lege([termin('2026-10-17', '2026-10-17')], [1, 2, 3, 4, 5]);
    expect(segments.map(kurz)).toEqual(['W2 c5+1 L0']);
  });

  it('ohne Arbeitstage laufen Balken durch, nur Sa/So sind frei markiert', () => {
    expect(lege([termin('2026-10-16', '2026-10-19')]).segments.map(kurz)).toEqual([
      'W2 c4+3 L0',
      'W3 c0+1 L0',
    ]);
    expect([0, 1, 2, 3, 4, 5, 6].map((c) => isFreeColumn(c, null))).toEqual([
      false,
      false,
      false,
      false,
      false,
      true,
      true,
    ]);
    expect([0, 1, 2, 3, 4, 5, 6].map((c) => isFreeColumn(c, [1, 2, 3, 4]))).toEqual([
      false,
      false,
      false,
      false,
      true,
      true,
      true,
    ]);
  });

  it('normalizeWorkdays: Zahlen 1–7, doppelt und Unsinn fallen weg, leer heißt nicht gesetzt', () => {
    expect(normalizeWorkdays(['5', 1, 1, 9, 'x', 3])).toEqual([1, 3, 5]);
    expect(normalizeWorkdays([])).toBeNull();
    expect(normalizeWorkdays(undefined)).toBeNull();
    expect(normalizeWorkdays('1,2')).toBeNull();
  });
});
