import { describe, expect, it } from 'vitest';
import { AuftragFehler, fotoMass, pruefeAuftrag } from '../blick.js';

/**
 * The service "Blick" opens only paths of the Apps frontend (ADR 0396). Where the browser goes is set by
 * the service — a request that smuggles in a whole address or a foreign host is
 * rejected before a browser starts.
 */
const token = 'x'.repeat(40);

describe('pruefeAuftrag', () => {
  it('nimmt Pfad, Token und Ansicht', () => {
    expect(pruefeAuftrag({ pfad: '/arch/maengel', token, ansicht: 'tablet' })).toEqual({
      pfad: '/arch/maengel',
      token,
      ansicht: 'tablet',
    });
    expect(pruefeAuftrag({ pfad: '/laden/abholung?kunde=3', token }).ansicht).toBe('desktop');
  });

  it('weist ganze Adressen, fremde Hosts und Unsinn ab', () => {
    for (const pfad of [
      'https://example.com/',
      '//example.com/x',
      'arch/maengel',
      '/a b',
      '/x#frag',
      '/' + 'a'.repeat(400),
      42,
    ]) {
      expect(() => pruefeAuftrag({ pfad, token })).toThrow(AuftragFehler);
    }
    expect(() => pruefeAuftrag({ pfad: '/a', token: 'kurz' })).toThrow(/token/);
    expect(() => pruefeAuftrag({ pfad: '/a', token, ansicht: 'handy' })).toThrow(/ansicht/);
  });
});

/**
 * The photo (ADR 0490) is produced only on request of the backend — that decides whether an image may go to a
 * model. Without the flag the job stays as it was before ADR 0490.
 */
describe('Foto im Auftrag', () => {
  it('ist ohne Angabe aus und nimmt nur Wahrheitswerte', () => {
    expect(pruefeAuftrag({ pfad: '/a', token })).not.toHaveProperty('foto');
    expect(pruefeAuftrag({ pfad: '/a', token, foto: false })).not.toHaveProperty('foto');
    expect(pruefeAuftrag({ pfad: '/a', token, foto: true }).foto).toBe(true);
    expect(() => pruefeAuftrag({ pfad: '/a', token, foto: 'ja' })).toThrow(/foto/);
  });

  it('verkleinert den Desktop auf 1200 px lange Kante und lässt das Tablet, wie es ist', () => {
    expect(fotoMass('desktop')).toEqual({ skala: 1200 / 1440, breite: 1200, hoehe: 750 });
    expect(fotoMass('tablet')).toEqual({ skala: 1, breite: 820, hoehe: 1180 });
  });
});
