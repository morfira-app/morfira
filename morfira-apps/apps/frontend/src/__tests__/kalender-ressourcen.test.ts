// @vitest-environment node
import { describe, it, expect } from 'vitest';

import {
  addDays,
  buildWeekGrid,
  calendarItems,
  isoWeekNumber,
  layoutResources,
  resourceColor,
  resourceRows,
  RESOURCE_PALETTE,
  weekStart,
} from '../features/elements/calendar/calendar-grid.js';

/**
 * Week and resources (ADR 0303) — the calculation without DOM: weeks
 * across month and year boundaries, calendar weeks, which resources appear as a row and in
 * which order, and that an appointment stands only in the row of its resource.
 */

describe('Woche', () => {
  it('die Woche beginnt am Montag — auch über den Jahreswechsel', () => {
    expect(weekStart('2026-10-18')).toBe('2026-10-12'); // Sunday → the Monday before
    expect(weekStart('2026-10-19')).toBe('2026-10-19');
    expect(buildWeekGrid('2027-01-01').map((d) => d.date)).toEqual([
      '2026-12-28',
      '2026-12-29',
      '2026-12-30',
      '2026-12-31',
      '2027-01-01',
      '2027-01-02',
      '2027-01-03',
    ]);
    expect(addDays('2026-02-28', 1)).toBe('2026-03-01');
  });

  it('Kalenderwochen nach ISO 8601', () => {
    expect(isoWeekNumber('2026-10-19')).toBe(43);
    expect(isoWeekNumber('2026-01-01')).toBe(1); // Thursday
    expect(isoWeekNumber('2027-01-01')).toBe(53); // Friday belongs to week 53 of 2026
    expect(isoWeekNumber('2027-01-04')).toBe(1);
  });
});

const ZEILEN = [
  { k: 'Kolonne 2', s: '2026-10-19', e: '2026-10-21', t: 'A' },
  { k: 'Kolonne 1', s: '2026-10-20', e: '2026-10-20', t: 'B' },
  { k: 'Subunternehmer', s: '2026-10-22', e: '2026-10-23', t: 'C' },
  { k: null, s: '2026-10-19', e: '2026-10-19', t: 'D' },
];
const items = calendarItems(ZEILEN, 's', 'e');

describe('Ressourcenzeilen', () => {
  it('erst die Auswahlwerte des Modells in ihrer Reihenfolge, dann Fremdes, zuletzt „ohne Zuordnung"', () => {
    expect(resourceRows(items, 'k', ['Kolonne 1', 'Kolonne 2', 'Büro'])).toEqual([
      { key: 'Kolonne 1', declared: true },
      { key: 'Kolonne 2', declared: true },
      // Without an appointment — it is there anyway, otherwise you would not see who is free.
      { key: 'Büro', declared: true },
      { key: 'Subunternehmer', declared: false },
      { key: '', declared: false },
    ]);
  });

  it('ohne Datenmodell die vorkommenden Werte, alphabetisch', () => {
    expect(resourceRows(items, 'k', null).map((r) => r.key)).toEqual([
      'Kolonne 1',
      'Kolonne 2',
      'Subunternehmer',
      '',
    ]);
  });

  it('ein Termin steht nur in der Zeile seiner Ressource', () => {
    const woche = buildWeekGrid('2026-10-19');
    const zeilen = resourceRows(items, 'k', ['Kolonne 1', 'Kolonne 2', 'Büro']);
    const layouts = layoutResources(woche, items, 'k', zeilen, { maxLanes: 4 });
    const titel = (k: string) => layouts.get(k)!.segments.map((s) => s.item.row['t']);
    expect(titel('Kolonne 2')).toEqual(['A']);
    expect(layouts.get('Kolonne 2')!.segments[0]).toMatchObject({ col: 0, span: 3 });
    expect(titel('Kolonne 1')).toEqual(['B']);
    expect(titel('Büro')).toEqual([]);
    expect(titel('')).toEqual(['D']);
  });

  it('mit Arbeitstagen Mo–Fr: Do–Sa wird nur Do–Fr', () => {
    const woche = buildWeekGrid('2026-10-19');
    const lang = calendarItems([{ k: 'K', s: '2026-10-22', e: '2026-10-24' }], 's', 'e');
    const layouts = layoutResources(woche, lang, 'k', [{ key: 'K', declared: true }], {
      workdays: [1, 2, 3, 4, 5],
      maxLanes: 4,
    });
    expect(layouts.get('K')!.segments.map((s) => [s.col, s.span])).toEqual([[3, 2]]);
  });
});

describe('Farbe je Ressource', () => {
  it('gesetzte Farbe vor Palette; „ohne Zuordnung" grau', () => {
    expect(resourceColor('Kolonne 1', 0, { 'Kolonne 1': '#123456' })).toBe('#123456');
    expect(resourceColor('Kolonne 2', 1, { 'Kolonne 1': '#123456' })).toBe(RESOURCE_PALETTE[1]);
    expect(resourceColor('X', RESOURCE_PALETTE.length, null)).toBe(RESOURCE_PALETTE[0]);
    expect(resourceColor('', 3, null)).toBe('#64748b');
  });
});
