import { describe, it, expect } from 'vitest';
import {
  AKZENT_SCHRIFT_MINDESTKONTRAST,
  APPEARANCE_PRESETS,
  DIAGRAMM_REIHEN,
  NEUTRAL_RAMPS,
  OPTIK_GENERATIONEN,
  akzentAlsSchrift,
  appearanceToCssVars,
  checkAppearanceContrast,
  contrastRatio,
  diagrammReihe,
  hexToOklch,
  oklchToHex,
  presetToAppearance,
  toComparableHex,
} from '../appearance.js';

/**
 * GUARD for ADR 0475 — accent as text and the chart series derived from the accent.
 * Both are tokens on the wrapper; they are only read in appearance generation 2.
 */

const FLAECHEN = (neutral: keyof typeof NEUTRAL_RAMPS, scheme: 'light' | 'dark') =>
  (scheme === 'dark'
    ? [NEUTRAL_RAMPS[neutral][800]!, NEUTRAL_RAMPS[neutral][900]!]
    : ['#ffffff', NEUTRAL_RAMPS[neutral][50]!]
  ).map((f) => toComparableHex(f)!);

describe('Akzent als Schrift', () => {
  it('der Befund aus dem Mockup: #059669 trägt auf Weiß nur 3,8:1 — die Schrift wird nachgedunkelt', () => {
    expect(contrastRatio('#059669', '#ffffff')!).toBeLessThan(4.5);
    const schrift = akzentAlsSchrift('#059669', FLAECHEN('stone', 'light'), 'light');
    expect(schrift).not.toBe('#059669');
    for (const f of FLAECHEN('stone', 'light')) {
      expect(contrastRatio(schrift, f)!).toBeGreaterThanOrEqual(4.5);
    }
    // The same hue, just darker — not a different green.
    expect(Math.abs(hexToOklch(schrift)!.h - hexToOklch('#059669')!.h)).toBeLessThan(6);
  });

  it('ein Akzent, der schon trägt, bleibt unverändert', () => {
    expect(akzentAlsSchrift('#2563eb', FLAECHEN('gray', 'light'), 'light')).toBe('#2563eb');
  });

  it('im Dunkeln wird aufgehellt, nicht abgedunkelt', () => {
    const schrift = akzentAlsSchrift('#0069a8', FLAECHEN('slate', 'dark'), 'dark');
    expect(hexToOklch(schrift)!.l).toBeGreaterThan(hexToOklch('#0069a8')!.l);
    for (const f of FLAECHEN('slate', 'dark')) {
      expect(contrastRatio(schrift, f)!).toBeGreaterThanOrEqual(4.5);
    }
  });

  it('alle sechs Presets, hell und dunkel: 4,5:1 auf Karte und Seitengrund', () => {
    for (const p of APPEARANCE_PRESETS) {
      for (const scheme of ['light', 'dark'] as const) {
        const v = appearanceToCssVars(presetToAppearance(p.key), scheme);
        const schrift = v['--accent-text']!;
        expect(schrift, `${p.key}/${scheme}`).toMatch(/^#[0-9a-f]{6}$/);
        for (const f of FLAECHEN(p.neutral, scheme)) {
          expect(contrastRatio(schrift, f)!, `${p.key}/${scheme} auf ${f}`).toBeGreaterThanOrEqual(
            AKZENT_SCHRIFT_MINDESTKONTRAST
          );
        }
      }
    }
  });

  it('die Kontrastprüfung führt den Akzent als Schrift — und alle Presets bestehen sie', () => {
    for (const p of APPEARANCE_PRESETS) {
      const befunde = checkAppearanceContrast(presetToAppearance(p.key));
      const schrift = befunde.filter((b) => b.key === 'accentText');
      expect(schrift.map((b) => b.scheme).sort(), p.key).toEqual(['dark', 'light']);
      for (const b of befunde)
        expect(b.ok, `${p.key} · ${b.scheme}/${b.key} = ${b.ratio}`).toBe(true);
    }
  });

  it('die Prüfung schlägt an, wenn der Wert nicht trägt (Gegenprobe der Prüfung selbst)', () => {
    // Without the calculation the text would be the accent — for fresh-green in light mode 3.8:1.
    expect(contrastRatio('#059669', '#ffffff')!).toBeLessThan(AKZENT_SCHRIFT_MINDESTKONTRAST);
  });
});

describe('Diagramm-Reihe aus dem Akzent', () => {
  it('erste Farbe ist der Akzent, zweite ein neutraler Ton der App-Reihe', () => {
    const reihe = diagrammReihe('#2563eb', 'slate', 'light');
    expect(reihe[0]).toBe('#2563eb');
    expect(reihe[1]).toBe(toComparableHex(NEUTRAL_RAMPS.slate[500]));
    expect(diagrammReihe('#a684ff', 'zinc', 'dark')[1]).toBe(
      toComparableHex(NEUTRAL_RAMPS.zinc[400])
    );
    // ADR 0495: the gray steps aside by one level where the usual one is too close to the accent (amber
    // light: stone 500 only ΔE 13.2 under normal vision) — it remains a gray of the app's series.
    expect(diagrammReihe('#b45309', 'stone', 'light')[1]).toBe(
      toComparableHex(NEUTRAL_RAMPS.stone[600])
    );
  });

  it('keine Begleitfarbe liegt im Farbton näher als 35° am Akzent', () => {
    for (const p of APPEARANCE_PRESETS) {
      for (const scheme of ['light', 'dark'] as const) {
        const akzent = scheme === 'dark' ? p.accentDark : p.accent;
        const reihe = diagrammReihe(akzent, p.neutral, scheme);
        expect(reihe, `${p.key}/${scheme}`).toHaveLength(DIAGRAMM_REIHEN);
        expect(new Set(reihe).size).toBe(reihe.length);
        const ton = hexToOklch(akzent)!.h;
        for (const farbe of reihe.slice(2)) {
          const d = Math.abs(hexToOklch(farbe)!.h - ton) % 360;
          expect(Math.min(d, 360 - d), `${p.key}/${scheme}: ${farbe}`).toBeGreaterThanOrEqual(35);
        }
      }
    }
  });

  it('am Wrapper als --chart-1 … --chart-8, je Farbschema', () => {
    const hell = appearanceToCssVars(presetToAppearance('warm-amber'), 'light');
    const dunkel = appearanceToCssVars(presetToAppearance('warm-amber'), 'dark');
    expect(hell['--chart-1']).toBe('#b45309');
    expect(dunkel['--chart-1']).toBe('#ffb900');
    for (let i = 1; i <= DIAGRAMM_REIHEN; i++) {
      expect(hell[`--chart-${i}`], `--chart-${i}`).toMatch(/^#[0-9a-f]{6}$/);
    }
    expect(hell['--chart-9']).toBeUndefined();
  });

  it('ohne Akzent kein Token — die Zusage aus ADR 0007 bleibt', () => {
    for (const scheme of ['light', 'dark'] as const) {
      const v = appearanceToCssVars({ neutral: 'stone' }, scheme);
      expect(v['--accent-text']).toBeUndefined();
      expect(v['--chart-1']).toBeUndefined();
    }
  });
});

describe('hexToOklch', () => {
  it('ist die Umkehrung von oklchToHex', () => {
    for (const wert of ['oklch(54.6% 0.245 262.881)', 'oklch(66.6% 0.179 58.318)']) {
      const hex = oklchToHex(wert)!;
      const zurueck = hexToOklch(hex)!;
      expect(oklchToHex(`oklch(${zurueck.l * 100}% ${zurueck.c} ${zurueck.h})`)).toBe(hex);
    }
  });
});

describe('Optik-Generation 2 nennt, was sie ändert', () => {
  it('trägt die drei Änderungen aus AP 1.1', () => {
    expect(OPTIK_GENERATIONEN.find((g) => g.nummer === 2)!.sichtbar).toEqual(
      expect.arrayContaining(['akzentKnoepfe', 'akzentVerweise', 'akzentDiagramme'])
    );
  });
});
