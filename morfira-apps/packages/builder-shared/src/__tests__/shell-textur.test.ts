import { describe, it, expect } from 'vitest';
import { appearanceSchema } from '@morfira/zod-schemas';
import { oklchToHex } from '../appearance.js';
import { resolveShell, shellTextur, type ShellStil, type ShellTextur } from '../shell.js';

/** ADR 0541 — textures of the menu column. */

describe('Schema und Vorgabe', () => {
  it('die Instanz nimmt eine der vier Texturen an, sonst nichts', () => {
    expect(appearanceSchema.parse({ shell: { textur: 'linien' } }).shell?.textur).toBe('linien');
    expect(appearanceSchema.safeParse({ shell: { textur: 'marmor' } }).success).toBe(false);
  });
  it('ohne Angabe keine Textur — auch in der Vorgabe neuer Installationen', () => {
    expect(shellTextur(null)).toBe('keine');
    expect(shellTextur({ shell: { stil: 'verlauf' } })).toBe('keine');
    expect(resolveShell(null, 'light').textur).toBe('keine');
    expect(resolveShell(null, 'light').vars).not.toHaveProperty('--shell-textur-tinte');
  });
});

describe('Musterfarbe', () => {
  it('auf dunkler Spalte ein helles Muster mit Deckkraft, auf heller der Akzent', () => {
    const dunkel = resolveShell(
      { shell: { stil: 'getoent', textur: 'punkte', farben: { preset: 'morfira' } } },
      'light'
    );
    expect(dunkel.vars['--shell-textur-tinte']).toMatch(/^#[0-9a-f]{8}$/);
    const hell = resolveShell(
      { shell: { stil: 'hell', textur: 'linien', farben: { akzent: '#1d4ed8' } } },
      'light'
    );
    expect(hell.vars['--shell-textur-tinte']!.slice(0, 7)).toBe('#1d4ed8');
  });
  it('Körnung: weißes Korn auf dunkler, schwarzes auf heller Spalte — eigene Variable', () => {
    const d = resolveShell({ shell: { stil: 'getoent', textur: 'koernung' } }, 'dark');
    expect(d.vars['--shell-koernung-tinte']!.slice(0, 7)).toBe('#ffffff');
    const h = resolveShell({ shell: { stil: 'hell', textur: 'koernung' } }, 'light');
    expect(h.vars['--shell-koernung-tinte']!.slice(0, 7)).toBe('#000000');
    expect(h.vars).not.toHaveProperty('--shell-textur-tinte');
  });
  it('auch „Klassisch“ trägt eine Textur', () => {
    const r = resolveShell({ shell: { stil: 'klassisch', textur: 'linien' } }, 'light');
    expect(r.textur).toBe('linien');
    expect(r.vars['--shell-textur-tinte']).toBeDefined();
  });
});

// Contrast with pattern: every hue in 5° steps × four styles × three textures × both schemes.
describe('Kontrast mit Textur für jeden Farbton', () => {
  const stile: ShellStil[] = ['klassisch', 'hell', 'getoent', 'verlauf'];
  const texturen: ShellTextur[] = ['koernung', 'punkte', 'linien'];
  const toene = Array.from({ length: 72 }, (_, i) => i * 5);
  for (const textur of texturen) {
    for (const scheme of ['light', 'dark'] as const) {
      it(`${textur} · ${scheme}`, () => {
        for (const stil of stile) {
          for (const h of toene) {
            const farbe = oklchToHex(`oklch(0.55 0.2 ${h})`)!;
            for (const farben of [{ akzent: farbe }, { akzent: farbe, rahmen: farbe }]) {
              const { kontrast: k } = resolveShell({ shell: { stil, textur, farben } }, scheme);
              const wo = `${stil}/${textur}/${scheme}/${h}°`;
              expect(k.menue, wo).toBeGreaterThanOrEqual(4.5);
              expect(k.rubrik, wo).toBeGreaterThanOrEqual(4.5);
              expect(k.titel, wo).toBeGreaterThanOrEqual(4.5);
              expect(k.aktiv, wo).toBeGreaterThanOrEqual(4.5);
              expect(k.marke, wo).toBeGreaterThanOrEqual(3);
            }
          }
        }
      });
    }
  }
  it('das Muster senkt den gerechneten Kontrast — es wird mitgerechnet, nicht übergangen', () => {
    const ohne = resolveShell({ shell: { stil: 'getoent' } }, 'light').kontrast.menue;
    const mit = resolveShell({ shell: { stil: 'getoent', textur: 'koernung' } }, 'light').kontrast
      .menue;
    expect(mit).toBeLessThan(ohne);
  });
});
