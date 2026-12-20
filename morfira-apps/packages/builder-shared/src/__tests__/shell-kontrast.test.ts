import { describe, it, expect } from 'vitest';
import { contrastRatio, hexToOklch } from '../appearance.js';
import {
  MORFIRA_FARBEN,
  checkShellContrast,
  resolveShell,
  shellBefunde,
  SHELL_MARKE_KONTRAST,
  SHELL_SCHRIFT_KONTRAST,
} from '../shell.js';

/** ADR 0540 — the contrast guard of the shell. */

describe('checkShellContrast', () => {
  it('fünf Befunde je Schema, in der Reihenfolge der Kontrastzeile', () => {
    const befunde = checkShellContrast(null);
    expect(befunde.map((b) => `${b.scheme}:${b.key}`)).toEqual([
      'light:shellMenue',
      'light:shellAktiv',
      'light:shellRubrik',
      'light:shellTitel',
      'light:shellMarke',
      'dark:shellMenue',
      'dark:shellAktiv',
      'dark:shellRubrik',
      'dark:shellTitel',
      'dark:shellMarke',
    ]);
  });
  it('der Auslieferungsstand und der Bestand sind ohne Befund', () => {
    // A guard that nags about its own shipped state gets ignored (ADR 0094).
    for (const quelle of [null, { shell: { stil: 'klassisch' as const } }]) {
      expect(checkShellContrast(quelle).filter((b) => !b.ok)).toEqual([]);
    }
  });
  it('Schwellen: Schrift 4,5 : 1, Strich und Symbol 3 : 1', () => {
    const b = checkShellContrast(null);
    expect(b.find((x) => x.key === 'shellMenue')!.required).toBe(SHELL_SCHRIFT_KONTRAST);
    expect(b.find((x) => x.key === 'shellMarke')!.required).toBe(SHELL_MARKE_KONTRAST);
  });
});

describe('Gegenproben: der Wächter schlägt an, wenn die Rechnung nicht hält', () => {
  const gut = { menue: 9, rubrik: 6, titel: 15, aktiv: 12, marke: 5 };
  it('zu schwacher Menütext', () => {
    const b = shellBefunde({ ...gut, menue: 3.9 }, 'dark');
    expect(b.filter((x) => !x.ok).map((x) => x.key)).toEqual(['shellMenue']);
    expect(b.find((x) => x.key === 'shellMenue')!.ratio).toBe(3.9);
  });
  it('knapp unter der Schwelle zählt als Befund, auch wenn gerundet 4,5 dasteht', () => {
    const b = shellBefunde({ ...gut, rubrik: 4.46 }, 'light');
    const rubrik = b.find((x) => x.key === 'shellRubrik')!;
    expect(rubrik.ratio).toBe(4.5);
    expect(rubrik.ok).toBe(false);
  });
  it('Strich auf 2,9 : 1 — Schrift ist gut, die Marke nicht', () => {
    const b = shellBefunde({ ...gut, marke: 2.9 }, 'light');
    expect(b.filter((x) => !x.ok).map((x) => x.key)).toEqual(['shellMarke']);
  });
  it('genau auf der Schwelle ist in Ordnung', () => {
    const b = shellBefunde({ ...gut, aktiv: 4.5, marke: 3 }, 'light');
    expect(b.every((x) => x.ok)).toBe(true);
  });
});

describe('E3 in der Shell: Bernstein auf heller Spalte', () => {
  it('„Hell“ mit Morfira: der Strich wird zum dunkleren Bernstein und hält 3 : 1', () => {
    const r = resolveShell({ shell: { stil: 'hell', farben: { preset: 'morfira' } } }, 'light');
    const marke = r.vars['--shell-marke']!;
    expect(marke).not.toBe(MORFIRA_FARBEN.akzent);
    expect(contrastRatio(marke, r.vars['--shell-rahmen']!)!).toBeGreaterThanOrEqual(3);
    // The hue stays amber — darker, not different.
    expect(Math.abs(hexToOklch(marke)!.h - hexToOklch(MORFIRA_FARBEN.akzent)!.h)).toBeLessThan(6);
    expect(r.kontrast.marke).toBeGreaterThanOrEqual(3);
  });
  it('ein Akzent, der schon trägt, bleibt wörtlich', () => {
    const r = resolveShell({ shell: { stil: 'hell', farben: { akzent: '#1d4ed8' } } }, 'light');
    expect(r.vars['--shell-marke']).toBe('#1d4ed8');
  });
  it('im Dunkeln und auf dunklen Stilen trägt Bernstein ohne Anpassung', () => {
    for (const stil of ['getoent', 'verlauf'] as const) {
      const r = resolveShell({ shell: { stil, farben: { preset: 'morfira' } } }, 'light');
      expect(r.kontrast.marke).toBeGreaterThanOrEqual(3);
    }
  });
});

describe('Klassisch dunkel: Rubrik über 4,5 : 1 (vorher gray-500 auf gray-950, 4,2 : 1)', () => {
  it('der Resolver rechnet mit dem Wert aus index.css', () => {
    expect(resolveShell({ shell: { stil: 'klassisch' } }, 'dark').kontrast.rubrik).toBeGreaterThan(
      4.5
    );
  });
});
