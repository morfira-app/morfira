import { describe, it, expect } from 'vitest';

import {
  isoInOrtszeit,
  ORTSZEIT_SETZEN_SQL,
  zeilenInOrtszeit,
  zeitpunktInOrtszeit,
} from '../services/records/locale-coerce.js';
import { validateAndCoerce } from '../services/records/record-schema.js';

/**
 * Times without an offset mean local time (ADR 0408, physio demo PH4).
 *
 * `datetime-local`, actions and the assistant wrote `2026-11-06T10:00`; the database
 * (session time zone UTC) read it as 10:00 UTC, the display converted back to local time — the appointment
 * showed at 11:00, in summer at 12:00.
 */
describe('isoInOrtszeit', () => {
  it('versieht eine Uhrzeit ohne Versatz mit dem Versatz der Ortszeit — Winter und Sommer', () => {
    expect(isoInOrtszeit('2026-11-06T10:00')).toBe('2026-11-06T10:00:00+01:00');
    expect(isoInOrtszeit('2026-07-06T10:00')).toBe('2026-07-06T10:00:00+02:00');
    expect(isoInOrtszeit('2026-11-06 10:00:30')).toBe('2026-11-06T10:00:30+01:00');
  });

  it('behält Bruchteile der Sekunde vor dem Versatz', () => {
    expect(isoInOrtszeit('2026-11-06T10:00:00.250')).toBe('2026-11-06T10:00:00.250+01:00');
  });

  it('liest ein reines Datum als Mitternacht hier', () => {
    expect(isoInOrtszeit('2026-11-06')).toBe('2026-11-06T00:00:00+01:00');
  });

  it('lässt Werte mit Versatz und Fremdes unberührt', () => {
    expect(isoInOrtszeit('2026-11-06T09:00:00.000Z')).toBeNull();
    expect(isoInOrtszeit('2026-11-06T10:00:00+01:00')).toBeNull();
    expect(isoInOrtszeit('morgen')).toBeNull();
    expect(isoInOrtszeit('2026-11-06T25:00')).toBeNull();
  });
});

describe('Schreibpfad eines datetime-Feldes', () => {
  const schema = { fields: [{ name: 'beginn', type: 'datetime' as const }] };

  it('schreibt die Eingabe eines Formulars als Ortszeit', () => {
    const out = validateAndCoerce(schema, { beginn: '2026-11-06T10:00' }, { isInsert: true });
    expect(out['beginn']).toBe('2026-11-06T10:00:00+01:00');
    expect(new Date(String(out['beginn'])).toISOString()).toBe('2026-11-06T09:00:00.000Z');
  });

  it('lässt einen Zeitpunkt mit Versatz, wie er ist', () => {
    const out = validateAndCoerce(
      schema,
      { beginn: '2026-11-06T09:00:00.000Z' },
      { isInsert: true }
    );
    expect(out['beginn']).toBe('2026-11-06T09:00:00.000Z');
  });
});

describe('Zeitpunkte für das Modell', () => {
  it('zeigt einen Zeitpunkt in Ortszeit mit Versatz', () => {
    expect(zeitpunktInOrtszeit(new Date('2026-11-06T09:00:00Z'))).toBe('2026-11-06T10:00:00+01:00');
    expect(zeitpunktInOrtszeit(new Date('2026-07-06T08:00:00Z'))).toBe('2026-07-06T10:00:00+02:00');
  });

  it('wandelt nur die Zeitpunkte einer Zeile', () => {
    const [z] = zeilenInOrtszeit([{ titel: 'KG', beginn: new Date('2026-11-06T09:00:00Z'), n: 3 }]);
    expect(z).toEqual({ titel: 'KG', beginn: '2026-11-06T10:00:00+01:00', n: 3 });
  });
});

describe('Ortszeit der Transaktion', () => {
  it('setzt die Zeitzone nur für die Transaktion', () => {
    expect(ORTSZEIT_SETZEN_SQL).toBe("SET LOCAL TIME ZONE 'Europe/Berlin'");
  });
});
