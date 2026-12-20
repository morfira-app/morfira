// @vitest-environment node
import { describe, it, expect } from 'vitest';
import {
  countWorkdays,
  daysBetween,
  endAfterWorkdays,
  planMove,
  planResize,
  shiftDateValue,
  type CalendarItem,
} from '../features/elements/calendar/calendar-grid.js';

/**
 * ADR 0305 — the computation behind dragging, without DOM: by how much an appointment moves, how
 * long it is afterwards (in working days, if any are set) and which value is written.
 */

const termin = (start: string, end: string): CalendarItem => ({ row: {}, start, end });
const MO_FR = [1, 2, 3, 4, 5];

describe('Arbeitstage zählen', () => {
  it('zählt nur die gesetzten Wochentage, beide Enden eingeschlossen', () => {
    // Do 22.10. bis Di 27.10.: Do, Fr, Mo, Di
    expect(countWorkdays('2026-10-22', '2026-10-27', MO_FR)).toBe(4);
    expect(countWorkdays('2026-10-24', '2026-10-25', MO_FR)).toBe(0);
  });

  it('endet am n-ten Arbeitstag; ein freier Beginn zählt nicht mit', () => {
    expect(endAfterWorkdays('2026-10-22', 3, MO_FR)).toBe('2026-10-26'); // Do, Fr, Mo
    expect(endAfterWorkdays('2026-10-24', 2, MO_FR)).toBe('2026-10-27'); // Sa → Mo, Di
    expect(endAfterWorkdays('2026-10-19', 1, MO_FR)).toBe('2026-10-19');
  });

  it('Abstand in Tagen, auch rückwärts und über die Zeitumstellung', () => {
    expect(daysBetween('2026-10-19', '2026-10-26')).toBe(7);
    expect(daysBetween('2026-10-26', '2026-10-19')).toBe(-7);
    expect(daysBetween('2026-10-24', '2026-10-26')).toBe(2); // 25.10. has 25 hours
  });
});

describe('Verschieben', () => {
  it('rückt um den Abstand vom gegriffenen Tag zum Ziel, nicht vom Beginn', () => {
    // Mon–Wed, grabbed on Wednesday, dragged to Friday → two days later
    const r = planMove(termin('2026-10-19', '2026-10-21'), '2026-10-21', '2026-10-23', null);
    expect(r).toEqual({ start: '2026-10-21', end: '2026-10-23' });
  });

  it('ohne Arbeitstage behält er seine Kalendertage — auch rückwärts', () => {
    const r = planMove(termin('2026-10-22', '2026-10-24'), '2026-10-22', '2026-10-15', null);
    expect(r).toEqual({ start: '2026-10-15', end: '2026-10-17' });
  });

  it('mit Arbeitstagen behält er seine Arbeitstage über das Wochenende', () => {
    // Mo–Mi = drei Arbeitstage, auf Donnerstag gezogen → Do, Fr, Mo
    const r = planMove(termin('2026-10-19', '2026-10-21'), '2026-10-19', '2026-10-22', MO_FR);
    expect(r).toEqual({ start: '2026-10-22', end: '2026-10-26' });
  });

  it('ein Termin über das Wochenende schrumpft zurück, wenn er davor landet', () => {
    // Do–Mo = drei Arbeitstage (Do, Fr, Mo), auf Montag gezogen → Mo–Mi
    const r = planMove(termin('2026-10-22', '2026-10-26'), '2026-10-22', '2026-10-19', MO_FR);
    expect(r).toEqual({ start: '2026-10-19', end: '2026-10-21' });
  });

  it('ein reiner Wochenendeinsatz behält seine Kalendertage', () => {
    const r = planMove(termin('2026-10-24', '2026-10-25'), '2026-10-24', '2026-10-31', MO_FR);
    expect(r).toEqual({ start: '2026-10-31', end: '2026-11-01' });
  });
});

describe('Ende ziehen', () => {
  it('das Ende wird der Zieltag', () => {
    expect(planResize(termin('2026-10-19', '2026-10-21'), '2026-10-23')).toEqual({
      start: '2026-10-19',
      end: '2026-10-23',
    });
  });

  it('nie vor den Beginn — dann bleibt ein eintägiger Termin', () => {
    expect(planResize(termin('2026-10-19', '2026-10-21'), '2026-10-16')).toEqual({
      start: '2026-10-19',
      end: '2026-10-19',
    });
  });
});

describe('geschriebener Wert', () => {
  it('ein Kalendertag bleibt ein Kalendertag', () => {
    expect(shiftDateValue('2026-10-19', '2026-10-23')).toBe('2026-10-23');
    expect(shiftDateValue(null, '2026-10-23')).toBe('2026-10-23');
    expect(shiftDateValue('kein Datum', '2026-10-23')).toBe('2026-10-23');
  });

  it('Mitternacht Ortszeit gilt als Kalendertag', () => {
    const mitternacht = new Date(2026, 9, 19, 0, 0, 0).toISOString();
    expect(shiftDateValue(mitternacht, '2026-10-23')).toBe('2026-10-23');
  });

  it('ein Zeitpunkt behält seine Uhrzeit am neuen Tag', () => {
    const halbAcht = new Date(2026, 9, 19, 7, 30, 0).toISOString();
    const neu = new Date(shiftDateValue(halbAcht, '2026-10-27'));
    expect([
      neu.getFullYear(),
      neu.getMonth(),
      neu.getDate(),
      neu.getHours(),
      neu.getMinutes(),
    ]).toEqual([2026, 9, 27, 7, 30]);
  });
});
