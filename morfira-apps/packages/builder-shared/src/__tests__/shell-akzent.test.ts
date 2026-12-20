import { describe, it, expect } from 'vitest';
import { contrastRatio, hexToOklch, mixHex, oklchToHex } from '../appearance.js';
import { shellAkzent } from '../shell.js';

/** The column in the “Klassisch” (classic) style: gray-800 (light) or gray-900 (dark), Tailwind 4. */
const SPALTEN = ['#1e2939', '#101828'];

describe('shellAkzent (ADR 0538)', () => {
  it('ohne gültigen Akzent: null — dann gelten die neutralen Vorgaben aus index.css', () => {
    expect(shellAkzent(undefined)).toBeNull();
    expect(shellAkzent('')).toBeNull();
    expect(shellAkzent('blau')).toBeNull();
    expect(shellAkzent('#12')).toBeNull();
  });

  it('behält den Farbton und legt die Helligkeit fest', () => {
    const blau = shellAkzent('#2563eb')!;
    const o = hexToOklch(blau.marke)!;
    expect(o.l).toBeCloseTo(0.8, 1);
    // `oklchToHex` clamps per channel instead of staying in the color space — that costs a few degrees for blue.
    expect(Math.abs(o.h - hexToOklch('#2563eb')!.h)).toBeLessThan(10);
    // Background at 20 % opacity (0x33).
    expect(blau.aktiv).toMatch(/^#[0-9a-f]{6}33$/);
  });

  it('Tinte (sehr dunkler Akzent) ergibt trotzdem einen sichtbaren Strich', () => {
    const tinte = shellAkzent('#1c2541')!;
    for (const spalte of SPALTEN)
      expect(contrastRatio(tinte.marke, spalte)!).toBeGreaterThanOrEqual(3);
  });

  // Against every hue: stroke ≥ 3 : 1 (control, WCAG 1.4.11), white text on the active background
  // ≥ 4.5 : 1 — on both columns. This is what allows the admin to choose freely (E5).
  it.each(Array.from({ length: 72 }, (_, i) => i * 5))('Farbton %i°', (h) => {
    const akzent = oklchToHex(`oklch(0.6 0.2 ${h})`)!;
    const { marke, aktiv } = shellAkzent(akzent)!;
    for (const spalte of SPALTEN) {
      expect(contrastRatio(marke, spalte)!).toBeGreaterThanOrEqual(3);
      const grund = mixHex(aktiv.slice(0, 7), spalte, 0.2)!;
      expect(contrastRatio('#ffffff', grund)!).toBeGreaterThanOrEqual(4.5);
    }
  });
});
