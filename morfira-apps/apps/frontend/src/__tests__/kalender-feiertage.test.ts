// @vitest-environment node
import { describe, it, expect } from 'vitest';
import {
  BUNDESLAENDER,
  easterSunday,
  holidaysBetween,
  holidaysOfYear,
  normalizeHolidayRegion,
  type HolidayRegion,
} from '../features/elements/calendar/feiertage.js';
import {
  buildWeekGrid,
  countWorkdays,
  layoutWeeks,
  planMove,
  type CalendarItem,
} from '../features/elements/calendar/calendar-grid.js';

/**
 * ADR 0306 — statutory public holidays per federal state, calculated locally, and how they enter the
 * workday calculation of the calendar. Spike V3: comparison against an
 * independent list 2018–2035, here the samples that pin down the special cases.
 */

const tage = (jahr: number, region: HolidayRegion) => [...holidaysOfYear(jahr, region).keys()];

describe('Ostersonntag', () => {
  it('trifft die bekannten Daten', () => {
    expect(
      [2019, 2024, 2025, 2026, 2027, 2028, 2029, 2030, 2038].map((j) => easterSunday(j))
    ).toEqual([
      '2019-04-21',
      '2024-03-31',
      '2025-04-20',
      '2026-04-05',
      '2027-03-28',
      '2028-04-16',
      '2029-04-01',
      '2030-04-21',
      '2038-04-25',
    ]);
  });
});

describe('bundesweit', () => {
  it('2026: die neun Feiertage, die überall gelten', () => {
    expect(tage(2026, 'DE')).toEqual([
      '2026-01-01',
      '2026-04-03',
      '2026-04-06',
      '2026-05-01',
      '2026-05-14',
      '2026-05-25',
      '2026-10-03',
      '2026-12-25',
      '2026-12-26',
    ]);
  });

  it('jedes Land hat sie alle', () => {
    const bund = tage(2027, 'DE');
    for (const land of BUNDESLAENDER)
      expect(tage(2027, land)).toEqual(expect.arrayContaining(bund));
  });
});

describe('je Land', () => {
  it('2026: Zahl der Feiertage je Land', () => {
    const zahl = Object.fromEntries(BUNDESLAENDER.map((l) => [l, tage(2026, l).length]));
    expect(zahl).toEqual({
      BW: 12,
      BY: 13,
      BE: 10,
      BB: 12,
      HB: 10,
      HH: 10,
      HE: 10,
      MV: 11,
      NI: 10,
      NW: 11,
      RP: 11,
      SL: 12,
      SN: 11,
      ST: 11,
      SH: 10,
      TH: 11,
    });
  });

  it('Buß- und Bettag nur in Sachsen, am Mittwoch vor dem 23. November', () => {
    const bb = [2026, 2027, 2028, 2029, 2030].map(
      (j) => [...holidaysOfYear(j, 'SN')].find(([, k]) => k === 'bussUndBettag')?.[0]
    );
    expect(bb).toEqual(['2026-11-18', '2027-11-17', '2028-11-22', '2029-11-21', '2030-11-20']);
    expect(holidaysOfYear(2026, 'BY').has('2026-11-18')).toBe(false);
  });

  it('Fronleichnam: 60 Tage nach Ostern, nur in sechs Ländern', () => {
    const mit = BUNDESLAENDER.filter((l) => holidaysOfYear(2026, l).has('2026-06-04'));
    expect(mit).toEqual(['BW', 'BY', 'HE', 'NW', 'RP', 'SL']);
  });

  it('Reformationstag: im Osten immer, im Norden seit 2018, 2017 überall', () => {
    expect(holidaysOfYear(2016, 'HH').has('2016-10-31')).toBe(false);
    expect(holidaysOfYear(2017, 'BY').has('2017-10-31')).toBe(true);
    expect(holidaysOfYear(2018, 'NI').has('2018-10-31')).toBe(true);
    expect(holidaysOfYear(2016, 'SN').has('2016-10-31')).toBe(true);
    expect(holidaysOfYear(2026, 'NW').has('2026-10-31')).toBe(false);
  });

  it('Frauentag in Berlin seit 2019, in Mecklenburg-Vorpommern seit 2023', () => {
    expect(holidaysOfYear(2018, 'BE').has('2018-03-08')).toBe(false);
    expect(holidaysOfYear(2019, 'BE').has('2019-03-08')).toBe(true);
    expect(holidaysOfYear(2022, 'MV').has('2022-03-08')).toBe(false);
    expect(holidaysOfYear(2023, 'MV').has('2023-03-08')).toBe(true);
  });

  it('Weltkindertag in Thüringen; Berlins einmalige Feiertage', () => {
    expect(holidaysOfYear(2026, 'TH').get('2026-09-20')).toBe('weltkindertag');
    expect(holidaysOfYear(2025, 'BE').get('2025-05-08')).toBe('tagDerBefreiung');
    expect(holidaysOfYear(2026, 'BE').has('2026-05-08')).toBe(false);
    expect(holidaysOfYear(2028, 'BE').get('2028-06-17')).toBe('tagDesVolksaufstands');
  });

  it('Mariä Himmelfahrt in Bayern und im Saarland; Oster- und Pfingstsonntag in Brandenburg', () => {
    const mit = BUNDESLAENDER.filter((l) => holidaysOfYear(2026, l).has('2026-08-15'));
    expect(mit).toEqual(['BY', 'SL']);
    expect(holidaysOfYear(2026, 'BB').get('2026-04-05')).toBe('ostersonntag');
    expect(holidaysOfYear(2026, 'BB').get('2026-05-24')).toBe('pfingstsonntag');
  });
});

describe('Einstellung', () => {
  it('nimmt Land oder DE, auch klein und mit DE-Vorsatz; Unbekanntes ist nicht gesetzt', () => {
    expect(normalizeHolidayRegion('by')).toBe('BY');
    expect(normalizeHolidayRegion('DE-NW')).toBe('NW');
    expect(normalizeHolidayRegion('de')).toBe('DE');
    expect(normalizeHolidayRegion('XX')).toBeNull();
    expect(normalizeHolidayRegion('')).toBeNull();
    expect(normalizeHolidayRegion(7)).toBeNull();
  });

  it('über mehrere Jahre', () => {
    const f = holidaysBetween('2026-12-01', '2027-01-31', 'DE');
    expect(f.get('2026-12-25')).toBe('weihnachten1');
    expect(f.get('2027-01-01')).toBe('neujahr');
  });
});

describe('Arbeitstage mit Feiertagen', () => {
  const MO_FR = [1, 2, 3, 4, 5];
  const NW = holidaysBetween('2026-01-01', '2026-12-31', 'NW');
  const termin = (start: string, end: string): CalendarItem => ({ row: {}, start, end });

  it('ein Feiertag zählt nicht als Arbeitstag', () => {
    // Mon 30.03. – Fri 03.04.2026: Good Friday is off
    expect(countWorkdays('2026-03-30', '2026-04-03', MO_FR, NW)).toBe(4);
    expect(countWorkdays('2026-03-30', '2026-04-03', MO_FR)).toBe(5);
  });

  it('verschoben über Ostern behält der Termin seine Arbeitstage', () => {
    // Two workdays (Mon–Tue), dragged onto Maundy Thursday → Thu, Tue after Easter
    const r = planMove(termin('2026-03-23', '2026-03-24'), '2026-03-23', '2026-04-02', MO_FR, NW);
    expect(r).toEqual({ start: '2026-04-02', end: '2026-04-07' });
  });

  it('der Balken wird am Feiertag unterbrochen — nur mit Arbeitstagen', () => {
    const woche = buildWeekGrid('2026-12-22'); // Mon 21. – Sun 27.12.
    const item = termin('2026-12-23', '2026-12-28');
    const mit = layoutWeeks(woche, [item], { workdays: MO_FR, holidays: NW, maxLanes: 3 });
    expect(mit.segments.map((s) => [s.col, s.span])).toEqual([[2, 2]]); // Wed–Thu
    const ohneArbeitstage = layoutWeeks(woche, [item], { holidays: NW, maxLanes: 3 });
    expect(ohneArbeitstage.segments.map((s) => [s.col, s.span])).toEqual([[2, 5]]);
  });

  it('ein Termin nur am Feiertag bleibt sichtbar', () => {
    const woche = buildWeekGrid('2026-12-22');
    const r = layoutWeeks(woche, [termin('2026-12-25', '2026-12-25')], {
      workdays: MO_FR,
      holidays: NW,
      maxLanes: 3,
    });
    expect(r.segments.map((s) => [s.col, s.span])).toEqual([[4, 1]]);
  });
});
