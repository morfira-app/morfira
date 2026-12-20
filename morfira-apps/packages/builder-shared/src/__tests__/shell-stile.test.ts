import { describe, it, expect } from 'vitest';
import { appearanceSchema, appThemeSchema } from '@morfira/zod-schemas';
import { oklchToHex, hexToOklch } from '../appearance.js';
import { resolveShell, shellFarben, MORFIRA_FARBEN, type ShellStil } from '../shell.js';

/** ADR 0539 — menu styles, color setting and the default for new installations. */

describe('Schema: shell nur an der Instanz', () => {
  it('die Instanz-Vorgabe nimmt shell an', () => {
    const r = appearanceSchema.parse({ shell: { stil: 'verlauf', farben: { preset: 'morfira' } } });
    expect(r.shell?.stil).toBe('verlauf');
  });
  it('ein unbekannter Stil und eine Nicht-Hex-Farbe werden abgelehnt', () => {
    expect(appearanceSchema.safeParse({ shell: { stil: 'bunt' } }).success).toBe(false);
    expect(appearanceSchema.safeParse({ shell: { farben: { rahmen: 'red' } } }).success).toBe(
      false
    );
  });
  it('das App-Schema kennt shell nicht — es fällt beim Prüfen weg', () => {
    const r = appThemeSchema.parse({ accent: '#2563eb', shell: { stil: 'hell' } }) as Record<
      string,
      unknown
    >;
    expect(r['shell']).toBeUndefined();
  });
});

describe('Vorgabe und Bestand (E4)', () => {
  it('ohne Einstellung: Getönt in den Farben von Morfira — der Rahmen ist exakt Tinte', () => {
    const r = resolveShell(null, 'light');
    expect(r.stil).toBe('getoent');
    expect(r.vars['--shell-rahmen']).toBe(MORFIRA_FARBEN.rahmen);
  });
  it('die Instanz-Akzentfarbe ändert an der Vorgabe nichts — Morfira gewinnt', () => {
    expect(resolveShell({ accent: '#059669' }, 'light').vars['--shell-rahmen']).toBe('#1c2541');
  });
  it('Bestand (Migration 301): klassisch, Strich aus der Akzent-Vorgabe der Instanz wie in Phase 2', () => {
    const r = resolveShell({ accent: '#2563eb', shell: { stil: 'klassisch' } }, 'light');
    expect(r.stil).toBe('klassisch');
    expect(r.vars['--shell-spalte']).toBeUndefined(); // gray tones from index.css
    expect(r.vars['--shell-marke']).toMatch(/^#[0-9a-f]{6}$/);
  });
  it('Klassisch ohne jeden Akzent: keine Variablen, neutrale Vorgaben', () => {
    expect(resolveShell({ shell: { stil: 'klassisch' } }, 'dark').vars).toEqual({});
  });
  it('eine Einstellung ohne Stil heißt klassisch, nicht Vorgabe', () => {
    expect(resolveShell({ shell: { farben: { preset: 'morfira' } } }, 'light').stil).toBe(
      'klassisch'
    );
  });
});

describe('Rahmen-Regeln bleiben wirksam', () => {
  it('der Resolver setzt keine Rolle, die index.css im Rahmen umstellt', () => {
    // Inline on the wrapper, it would beat the border rule on the same element (screenshot from the visual check).
    for (const stil of ['hell', 'getoent', 'verlauf'] as const) {
      expect(resolveShell({ shell: { stil } }, 'light').vars).not.toHaveProperty('--shell-oben');
    }
  });
});

describe('Farb-Setting (E5)', () => {
  it('Preset aus den App-Presets: Akzent und dunkler Akzent des Presets', () => {
    expect(shellFarben({ shell: { farben: { preset: 'fresh-green' } } })).toMatchObject({
      akzent: '#059669',
      akzentDunkel: '#00d492',
      neutral: 'stone',
    });
  });
  it('freie Farben gewinnen über das Preset; ein freier Akzent gilt auch im Dunkeln', () => {
    const f = shellFarben({ shell: { farben: { preset: 'morfira', akzent: '#7c3aed' } } });
    expect(f.akzent).toBe('#7c3aed');
    expect(f.akzentDunkel).toBe('#7c3aed');
    expect(f.rahmen).toBe('#1c2541');
  });
  it('eine eigene Rahmenfarbe färbt Getönt exakt', () => {
    const r = resolveShell({ shell: { stil: 'getoent', farben: { rahmen: '#3b2f2f' } } }, 'light');
    expect(r.vars['--shell-rahmen']).toBe('#3b2f2f');
  });
  it('Verlauf liefert einen Verlauf und eine feste Spaltenfarbe für das Telefon-Overlay', () => {
    const r = resolveShell({ shell: { stil: 'verlauf', farben: { preset: 'morfira' } } }, 'dark');
    expect(r.vars['--shell-verlauf']).toMatch(/^radial-gradient\(.+linear-gradient\(180deg/);
    expect(r.vars['--shell-spalte']).toMatch(/^#[0-9a-f]{6}$/);
  });
});

// Spike V4 and contrast guard (B7, ADR 0540): for every hue in 5° steps (accent and border free,
// E5) × four styles × both schemes the text of the column stays readable — at the least favorable
// point of the gradient, limit 4.5 : 1 —, and stroke and symbol of the active entry hold 3 : 1.
describe('V4: Kontrast für jeden Farbton', () => {
  const stile: ShellStil[] = ['klassisch', 'hell', 'getoent', 'verlauf'];
  const toene = Array.from({ length: 72 }, (_, i) => i * 5);
  for (const stil of stile) {
    for (const scheme of ['light', 'dark'] as const) {
      it(`${stil} · ${scheme}`, () => {
        for (const h of toene) {
          const farbe = oklchToHex(`oklch(0.55 0.2 ${h})`)!;
          for (const farben of [{ akzent: farbe }, { akzent: farbe, rahmen: farbe }]) {
            const { kontrast } = resolveShell({ shell: { stil, farben } }, scheme);
            const wo = `${stil}/${scheme}/${h}°/${'rahmen' in farben ? 'rahmen' : 'akzent'}`;
            expect(kontrast.menue, wo).toBeGreaterThanOrEqual(4.5);
            expect(kontrast.rubrik, wo).toBeGreaterThanOrEqual(4.5);
            expect(kontrast.titel, wo).toBeGreaterThanOrEqual(4.5);
            expect(kontrast.aktiv, wo).toBeGreaterThanOrEqual(4.5);
            expect(kontrast.marke, wo).toBeGreaterThanOrEqual(3);
          }
        }
      });
    }
  }
  it('Morfira in allen Stilen und Schemata', () => {
    for (const stil of stile) {
      for (const scheme of ['light', 'dark'] as const) {
        const { kontrast } = resolveShell(
          { shell: { stil, farben: { preset: 'morfira' } } },
          scheme
        );
        expect(kontrast.menue, `${stil}/${scheme}`).toBeGreaterThanOrEqual(4.5);
        expect(kontrast.aktiv, `${stil}/${scheme}`).toBeGreaterThanOrEqual(4.5);
      }
    }
  });
  it('eine zu helle eigene Rahmenfarbe behält Farbton, nicht Helligkeit', () => {
    const r = resolveShell({ shell: { stil: 'getoent', farben: { rahmen: '#c2410c' } } }, 'light');
    expect(r.vars['--shell-rahmen']).not.toBe('#c2410c');
    expect(
      Math.abs(hexToOklch(r.vars['--shell-rahmen']!)!.h - hexToOklch('#c2410c')!.h)
    ).toBeLessThan(10);
    expect(r.kontrast.menue).toBeGreaterThanOrEqual(4.5);
  });
});
