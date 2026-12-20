// @vitest-environment node
import { describe, it, expect } from 'vitest';
import {
  formatCell,
  formatNumber,
  formatPercent,
  formatBytes,
  formatDuration,
  formatRelativeTime,
  kuerzeId,
} from '../features/elements/table/formatters.js';

/**
 * Cell formats that turn a database value into a statement (O9).
 *
 * The finding from the appearance review: **0 of 120 columns** of the Core Console carried a
 * format. This became visible as ISO timestamps with microseconds across two lines, as
 * `duration_ms: 12394` and as full UUIDs that fill a column without saying anything. The
 * catalog knew nothing for this — it had `money` and `datetime`, but no number, no duration,
 * no relative time.
 *
 * Fixed display language in all checks: A test that adopts the machine's language
 * checks something different on a different machine.
 */
const DE = 'de-DE';

/**
 * `Intl` puts a **non-breaking** space (U+00A0) before units — indistinguishable in the source text from a
 * normal one. A test that expects it literally fails with
 * “expected '42,0 %' to be '42,0 %'”: two strings that look the same. That is why
 * we compare normalized; what is to be checked is the number and the unit, not the kind of spacing.
 */
const sichtbar = (t: string) => t.replace(/[\u00a0\u202f]/g, ' ');

describe('Zahl', () => {
  it('trennt Tausender — der Unterschied ist die Größenordnung', () => {
    expect(formatNumber(1234567, undefined, DE)).toBe('1.234.567');
  });
  it('hält die gewünschte Genauigkeit', () => {
    expect(formatNumber(3.14159, { precision: 2 }, DE)).toBe('3,14');
  });
  it('lässt stehen, was keine Zahl ist', () => {
    expect(formatNumber('n/a', undefined, DE)).toBe('n/a');
  });
  it('hängt eine Einheit an — Stunden brauchen keine Geld-Formatierung (Demo-Befund A3)', () => {
    expect(formatNumber(6.5, { precision: 2, suffix: ' h' }, DE)).toBe('6,50 h');
  });
});

/**
 * Unit per row (ADR 0477, spike G9): A line-item list shows “250 m” next to “120 Stk” in
 * the same column. A fixed `suffix` could not do that; `suffixField` reads the row's unit.
 */
describe('Zahl mit Einheit aus einer Spalte', () => {
  const zelle = (value: unknown, row: Record<string, unknown>, params: Record<string, unknown>) =>
    formatCell(value, { type: 'number', params }, { locale: DE, row, rowIndex: 0 });

  it('nimmt die Einheit der Zeile', () => {
    expect(zelle(250, { menge: 250, einheit: 'm' }, { suffixField: 'einheit' })).toBe('250 m');
    expect(zelle(1200, { einheit: 'Stk' }, { suffixField: 'einheit' })).toBe('1.200 Stk');
  });

  it('fällt bei leerer Einheit auf das feste suffix zurück — oder auf nichts', () => {
    expect(zelle(3, { einheit: '' }, { suffixField: 'einheit', suffix: ' h' })).toBe('3 h');
    expect(zelle(3, {}, { suffixField: 'einheit' })).toBe('3');
  });

  it('ohne suffixField rechnet die Spalte wie bisher (Bestand)', () => {
    expect(zelle(6.5, { einheit: 'm' }, { precision: 2, suffix: ' h' })).toBe('6,50 h');
  });
});

describe('Prozent', () => {
  it('liest einen Anteil als Anteil', () => {
    expect(sichtbar(formatPercent(0.42, undefined, DE))).toBe('42,0 %');
  });
  it('liest ganze Prozente, wenn die Quelle so speichert', () => {
    // Both spellings occur in the same attachment; from the value alone it cannot be
    // told which one is meant — that is why the column says it.
    expect(sichtbar(formatPercent(42, { factor: false }, DE))).toBe('42,0 %');
  });
});

describe('Datenmenge', () => {
  it('nennt die Einheit, die ein Mensch liest', () => {
    expect(formatBytes(1536, undefined, DE)).toBe('1,5 kB');
    expect(formatBytes(512, undefined, DE)).toBe('512 B');
    expect(formatBytes(5_368_709_120, undefined, DE)).toBe('5,4 GB');
  });
});

describe('Dauer', () => {
  it('wechselt die Einheit mit der Größe', () => {
    // Milliseconds are the unit of the measurement, not of reading.
    expect(formatDuration(840, undefined, DE)).toBe('840 ms');
    expect(formatDuration(12394, undefined, DE)).toBe('12,4 s');
    expect(formatDuration(90000, undefined, DE)).toBe('1,5 min');
    expect(formatDuration(7_200_000, undefined, DE)).toBe('2,0 h');
  });
  it('nimmt auch Sekunden als Eingabe', () => {
    expect(formatDuration(90, { unit: 's' }, DE)).toBe('1,5 min');
  });
});

describe('Relative Zeit', () => {
  const JETZT = Date.parse('2026-09-22T12:00:00Z');
  const vor = (ms: number) => new Date(JETZT - ms).toISOString();

  it('beantwortet „wie alt", nicht „wann genau"', () => {
    expect(formatRelativeTime(vor(5 * 60_000), DE, JETZT)).toBe('vor 5 Minuten');
    expect(formatRelativeTime(vor(3 * 3_600_000), DE, JETZT)).toBe('vor 3 Stunden');
    expect(formatRelativeTime(vor(2 * 86_400_000), DE, JETZT)).toBe('vorgestern');
  });
  it('kommt mit der Zukunft zurecht', () => {
    expect(formatRelativeTime(new Date(JETZT + 3_600_000).toISOString(), DE, JETZT)).toBe(
      'in 1 Stunde'
    );
  });
  it('lässt stehen, was kein Zeitpunkt ist', () => {
    expect(formatRelativeTime('niemals', DE, JETZT)).toBe('niemals');
  });
});

describe('Gekürzte Kennung', () => {
  it('zeigt genug zum Wiedererkennen', () => {
    expect(kuerzeId('f9418a36-57e2-42d8-949f-7630809525ec')).toBe('f9418a36…');
  });
  it('kürzt nicht, was schon kurz ist', () => {
    expect(kuerzeId('kurz')).toBe('kurz');
  });
});
