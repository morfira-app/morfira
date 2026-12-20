import { describe, it, expect } from 'vitest';
import { cronMatches, isValidCron, parseCron } from '../services/workflows/cron-match.js';

/** Helper: local Date for the match tests (months are 0-based in JS). */
function at(y: number, mon1: number, d: number, h: number, min: number): Date {
  return new Date(y, mon1 - 1, d, h, min, 0, 0);
}

describe('parseCron / isValidCron', () => {
  it('akzeptiert gültige Ausdrücke', () => {
    expect(isValidCron('* * * * *')).toBe(true);
    expect(isValidCron('0 8 * * 1')).toBe(true);
    expect(isValidCron('*/15 9-17 * * 1-5')).toBe(true);
    expect(isValidCron('0 0 1,15 * *')).toBe(true);
  });

  it('verwirft ungültige Ausdrücke', () => {
    expect(isValidCron('* * * *')).toBe(false); // too few fields
    expect(isValidCron('60 * * * *')).toBe(false); // Minute out of range
    expect(isValidCron('* 24 * * *')).toBe(false); // Stunde out of range
    expect(isValidCron('* * * * 7')).toBe(false); // Wochentag out of range
    expect(isValidCron('5-2 * * * *')).toBe(false); // Bereich verkehrt
    expect(isValidCron('*/0 * * * *')).toBe(false); // Schritt 0
    expect(isValidCron('abc * * * *')).toBe(false);
  });

  it('expandiert Schritte/Bereiche/Listen korrekt', () => {
    expect([...parseCron('*/20 * * * *').minute]).toEqual([0, 20, 40]);
    expect([...parseCron('1-3 * * * *').minute]).toEqual([1, 2, 3]);
    expect([...parseCron('0 9-17/4 * * *').hour]).toEqual([9, 13, 17]);
  });
});

describe('cronMatches', () => {
  it('matcht jede Minute bei * * * * *', () => {
    expect(cronMatches('* * * * *', at(2026, 6, 17, 13, 37))).toBe(true);
  });

  it('matcht "Montag 8:00" (0 8 * * 1)', () => {
    expect(cronMatches('0 8 * * 1', at(2026, 6, 15, 8, 0))).toBe(true); // 2026-06-15 is a Monday
    expect(cronMatches('0 8 * * 1', at(2026, 6, 15, 8, 1))).toBe(false); // falsche Minute
    expect(cronMatches('0 8 * * 1', at(2026, 6, 16, 8, 0))).toBe(false); // Dienstag
  });

  it('matcht "1. des Monats 0:00" (0 0 1 * *)', () => {
    expect(cronMatches('0 0 1 * *', at(2026, 7, 1, 0, 0))).toBe(true);
    expect(cronMatches('0 0 1 * *', at(2026, 7, 2, 0, 0))).toBe(false);
  });

  it('nutzt Vixie-ODER-Semantik wenn dom UND dow eingeschränkt sind', () => {
    // "Am 1. ODER an einem Montag, 12:00"
    const expr = '0 12 1 * 1';
    expect(cronMatches(expr, at(2026, 7, 1, 12, 0))).toBe(true); // 1. (Mittwoch) → dom matcht
    expect(cronMatches(expr, at(2026, 6, 15, 12, 0))).toBe(true); // Montag → dow matcht
    expect(cronMatches(expr, at(2026, 6, 16, 12, 0))).toBe(false); // Tuesday, not the 1st
  });

  it('ungültiger Ausdruck matcht nie', () => {
    expect(cronMatches('nonsense', at(2026, 6, 17, 13, 37))).toBe(false);
  });
});
