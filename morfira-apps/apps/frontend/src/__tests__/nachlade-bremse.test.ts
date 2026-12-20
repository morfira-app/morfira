import { describe, it, expect } from 'vitest';
import { createNachladeBremse } from '../features/page-viewer/nachlade-bremse.js';

/**
 * ADR 0388 — the brake against reload loops. The plan list of the architecture-firm demo sent
 * 217 `/resolve` calls in 1.7 s on opening; afterwards the server answered with 429, and for a minute
 * no app was reachable (demo finding A5).
 */
describe('Nachlade-Bremse', () => {
  it('lässt normales Nachladen durch — auch schnelles Tippen', () => {
    let t = 0;
    const b = createNachladeBremse(20, 2000, () => t);
    for (let i = 0; i < 15; i++) {
      t += 100; // zehn Tasten je Sekunde
      expect(b.pruefe([1]).erlaubt).toEqual([1]);
    }
  });

  it('hält ein Element an, das in kurzer Zeit zu oft lädt — und nur dieses', () => {
    let t = 0;
    const b = createNachladeBremse(20, 2000, () => t);
    let angehalten: number[] = [];
    for (let i = 0; i < 25; i++) {
      t += 10;
      const r = b.pruefe([1]);
      angehalten = angehalten.concat(r.neuAngehalten);
    }
    expect(angehalten).toEqual([1]);
    expect(b.angehalten(1)).toBe(true);
    // Once halted, it stays halted — even after a pause.
    t += 60_000;
    expect(b.pruefe([1, 2])).toEqual({ erlaubt: [2], neuAngehalten: [] });
  });

  it('zählt nur Ladungen im Fenster', () => {
    let t = 0;
    const b = createNachladeBremse(3, 1000, () => t);
    for (let i = 0; i < 10; i++) {
      t += 500; // two per second — never more than three in the window
      expect(b.pruefe([7]).neuAngehalten).toEqual([]);
    }
  });
});
