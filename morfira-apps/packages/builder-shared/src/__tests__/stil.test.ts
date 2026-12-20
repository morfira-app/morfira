import { describe, it, expect } from 'vitest';
import {
  APPEARANCE_PRESETS,
  AKZENT_SCHRIFT_MINDESTKONTRAST,
  BEDIENELEMENT_MINDESTKONTRAST,
  NEUTRAL_RAMPS,
  STILE,
  STIL_TOKENS,
  STIL_VORGABE,
  WEICH_KARTE_GEGEN_GRUND,
  appStil,
  appearanceToCssVars,
  bedienelementRand,
  contrastRatio,
  hexToRgb,
  presetToAppearance,
  resolveAppearance,
  seitengrundWeich,
  stilFlaechen,
  stilToCssVars,
  stilToCssVarsAbgeschlossen,
  stilWert,
  toComparableHex,
  type Appearance,
  type NeutralRamp,
  type Stil,
} from '../appearance.js';
import { TON_STIL } from '../ton.js';

/**
 * GUARD for ADR 0488 — the style on the theme.
 *
 * 1. The style only takes effect from generation 2 and only as “weich” (soft): “sachlich” and “no
 *    value” set no token, so that an app without a style stays pixel-identical (the values of
 *    “sachlich” are the consumers' fallbacks — that the consumers read them is checked by
 *    `stil-tokens.test.ts` in the frontend).
 * 2. It does not cascade from the instance.
 * 3. The values are those of the mockup (spot check) and those of the tone table from ADR 0484.
 * 4. **Contrast and distinguishability** for both styles × six presets (+ none) × light/dark:
 *    card against background (in “weich” without a border: the surface alone), title and purpose
 *    sentence on the background, accent as text on every surface, border of the secondary action in
 *    the page header ≥ 3:1.
 */

const hex = (v: string) => toComparableHex(v)!;

describe('der Stil wirkt nur ab Generation 2 und nur als „weich“', () => {
  const basis: Appearance = { preset: 'warm-amber', ...presetToAppearance('warm-amber') };

  it('appStil: nur „weich“ ist weich, alles andere die Vorgabe', () => {
    expect(STIL_VORGABE).toBe('sachlich');
    expect(appStil({ stil: 'weich' })).toBe('weich');
    expect(appStil({ stil: 'sachlich' })).toBe('sachlich');
    expect(appStil({})).toBe('sachlich');
    expect(appStil({ stil: 'kontrastreich' })).toBe('sachlich');
    expect(appStil(undefined)).toBe('sachlich');
  });

  for (const scheme of ['light', 'dark'] as const) {
    it(`${scheme}: Generation 1 setzt mit „weich“ kein Stil-Token`, () => {
      expect(stilToCssVars({ ...basis, stil: 'weich' }, scheme)).toEqual({});
      expect(stilToCssVars({ ...basis, generation: 1, stil: 'weich' }, scheme)).toEqual({});
      expect(appearanceToCssVars({ ...basis, generation: 1, stil: 'weich' }, scheme)).toEqual(
        appearanceToCssVars(basis, scheme)
      );
    });

    it(`${scheme}: Generation 2 ohne Stil und mit „sachlich“ setzt kein Stil-Token`, () => {
      expect(stilToCssVars({ ...basis, generation: 2 }, scheme)).toEqual({});
      expect(stilToCssVars({ ...basis, generation: 2, stil: 'sachlich' }, scheme)).toEqual({});
      expect(appearanceToCssVars({ ...basis, generation: 2, stil: 'sachlich' }, scheme)).toEqual(
        appearanceToCssVars({ ...basis, generation: 2 }, scheme)
      );
    });

    it(`${scheme}: „weich“ setzt genau die Tokens, die sich von „sachlich“ unterscheiden`, () => {
      const vars = stilToCssVars({ ...basis, generation: 2, stil: 'weich' }, scheme);
      const soll = STIL_TOKENS.filter(
        (t) => stilWert(t, 'weich', 'stone', scheme) !== stilWert(t, 'sachlich', 'stone', scheme)
      ).map((t) => t.name);
      expect(Object.keys(vars).sort()).toEqual([...soll].sort());
      // No token outside the table — and none empty.
      for (const [k, v] of Object.entries(vars)) {
        expect(STIL_TOKENS.some((t) => t.name === k)).toBe(true);
        expect(v.trim()).not.toBe('');
      }
    });
  }

  it('„weich“ nimmt dem Tabellenkopf die Fläche — eine ausdrückliche Wahl der App gewinnt', () => {
    const weich = appearanceToCssVars({ ...basis, generation: 2, stil: 'weich' }, 'light');
    expect(weich['--table-header-bg']).toBe('var(--surface)');
    const gesetzt = appearanceToCssVars(
      { ...basis, generation: 2, stil: 'weich', table: { header: 'strong' } },
      'light'
    );
    expect(gesetzt['--table-header-bg']).toBe(NEUTRAL_RAMPS.stone[100]);
  });

  it('ab Generation 2 folgt die Tabelle der Reihe der App (Folgerung (e) aus ADR 0479)', () => {
    const dunkel = appearanceToCssVars({ ...basis, generation: 2 }, 'dark');
    expect(dunkel['--table-header-bg']).toBe(NEUTRAL_RAMPS.stone[900]);
    expect(dunkel['--table-row-line']).toBe(NEUTRAL_RAMPS.stone[700]);
    expect(dunkel['--table-hover']).toBe(NEUTRAL_RAMPS.stone[700]);
    expect(dunkel['--table-zebra-on']).toContain(NEUTRAL_RAMPS.stone[900]);
    // In generation 1 it stays with `index.css` (series `gray`) — no token set.
    const eins = appearanceToCssVars(basis, 'dark');
    expect(eins['--table-header-bg']).toBeUndefined();
    // An explicit table choice of the app remains.
    const gewaehlt = appearanceToCssVars(
      { ...basis, generation: 2, table: { rowHover: 'off', zebra: 'rows' } },
      'dark'
    );
    expect(gewaehlt['--table-hover']).toBe('transparent');
    expect(gewaehlt['--table-zebra']).toBe('var(--table-zebra-on)');
  });
});

describe('der Stil kaskadiert nicht', () => {
  it('eine Instanz-Vorgabe „weich“ erreicht die App nicht; die App gewinnt in beide Richtungen', () => {
    const instanz = { stil: 'weich' as Stil, accent: '#2563eb' };
    expect(resolveAppearance(instanz, {})).not.toHaveProperty('stil');
    expect(appStil(resolveAppearance(instanz, { generation: 2 }))).toBe('sachlich');
    expect(resolveAppearance(undefined, { stil: 'weich' }).stil).toBe('weich');
    expect(resolveAppearance(instanz, { stil: 'sachlich' }).stil).toBe('sachlich');
  });
});

describe('die Werte sind die des Mockups und der Ton-Tabelle', () => {
  const wert = (name: string, stil: Stil, scheme: 'light' | 'dark' = 'light') =>
    stilWert(STIL_TOKENS.find((t) => t.name === name)!, stil, 'stone', scheme);

  it('Rundung 14/10 px und runde Plakette, Titel 26 / Abschnitt 16 / Kachelzahl 30 px', () => {
    expect(wert('--abschnitt-rundung', 'weich')).toBe('14px');
    expect(wert('--bedienelement-rundung', 'weich')).toBe('10px');
    expect(wert('--plakette-rundung', 'weich')).toBe('999px');
    expect(wert('--seitentitel-groesse', 'weich')).toBe('26px');
    expect(wert('--abschnitt-titel-groesse', 'weich')).toBe('16px');
    expect(wert('--kachel-zahl-groesse', 'weich')).toBe('30px');
    expect(wert('--abschnitt-rahmen', 'weich')).toBe('none');
    expect(wert('--abschnitt-schatten', 'weich', 'light')).not.toBe('none');
    expect(wert('--abschnitt-schatten', 'weich', 'dark')).not.toBe(
      wert('--abschnitt-schatten', 'weich', 'light')
    );
  });

  it('Tönung und Kante kommen aus TON_STIL — gegen diese Werte rechnet der Ton-Wächter (ADR 0484)', () => {
    for (const stil of STILE) {
      expect(wert('--ton-toenung', stil)).toBe(`${TON_STIL[stil].toenung}%`);
      expect(wert('--ton-kante', stil)).toBe(`${TON_STIL[stil].kante}px`);
    }
    expect(TON_STIL.weich.toenung).toBe(10);
    expect(TON_STIL.weich.kante).toBe(0);
  });

  it('der getönte Seitengrund trifft für Stein das Mockup (#efeeec / #171412) auf ±2 je Kanal', () => {
    const nah = (ist: string, soll: string) => {
      const a = hexToRgb(ist)!;
      const b = hexToRgb(soll)!;
      return a.every((v, i) => Math.abs(v - b[i]!) <= 2);
    };
    expect(nah(seitengrundWeich('stone', 'light'), '#efeeec')).toBe(true);
    expect(nah(seitengrundWeich('stone', 'dark'), '#171412')).toBe(true);
  });

  it('jedes Token nennt einen Rückfall und einen Wert für „weich“', () => {
    const namen = new Set<string>();
    for (const t of STIL_TOKENS) {
      expect(t.name).toMatch(/^--[a-z-]+$/);
      expect(namen.has(t.name), `${t.name} doppelt`).toBe(false);
      namen.add(t.name);
      expect(t.sachlich.trim()).not.toBe('');
      for (const scheme of ['light', 'dark'] as const) {
        expect(stilWert(t, 'weich', 'gray', scheme).trim()).not.toBe('');
      }
    }
  });
});

/**
 * The contrast matrix: two styles × six presets and “without appearance” × light/dark.
 * Background = `--surface-sunken` in “sachlich”, the tinted background in “weich”; card = `--surface`.
 */
describe('Kontrast und Unterscheidbarkeit — beide Stile', () => {
  const faelle: Array<{ name: string; appearance: Appearance }> = [
    { name: 'ohne Erscheinungsbild', appearance: { neutral: 'gray' } },
    ...APPEARANCE_PRESETS.map((p) => ({ name: p.key, appearance: presetToAppearance(p.key) })),
  ];

  for (const stil of STILE) {
    for (const { name, appearance } of faelle) {
      for (const scheme of ['light', 'dark'] as const) {
        it(`${stil} · ${name} · ${scheme}`, () => {
          const a: Appearance = { ...appearance, generation: 2, stil };
          const v = appearanceToCssVars(a, scheme);
          const reihe = (a.neutral ?? 'gray') as NeutralRamp;
          const karte = hex(v['--surface']!);
          const grund = hex(v['--seitengrund'] ?? v['--surface-sunken']!);
          const rahmen = hex(v['--edge']!);

          if (stil === 'sachlich') {
            // The card carries a border — it separates it from the background (values from ADR 0479).
            expect(contrastRatio(rahmen, grund)!, 'Rahmen gegen Grund').toBeGreaterThanOrEqual(
              1.15
            );
          } else {
            // Without a border the surface alone must separate; the shadow does not count.
            expect(v['--abschnitt-rahmen']).toBe('none');
            expect(contrastRatio(karte, grund)!, 'Karte gegen Grund').toBeGreaterThanOrEqual(
              WEICH_KARTE_GEGEN_GRUND[scheme]
            );
          }

          // Title and purpose sentence sit on the background.
          expect(contrastRatio(hex(v['--content']!), grund)!, 'Titel').toBeGreaterThanOrEqual(7);
          expect(contrastRatio(hex(v['--content-muted']!), grund)!, 'Zweck').toBeGreaterThanOrEqual(
            4.5
          );

          // Accent as text on every surface of the style (card, sunken and tinted background) —
          // without an accent there is none (the default from `index.css` is not an accent of the app).
          const schrift = v['--accent-text'] ? hex(v['--accent-text']) : null;
          for (const f of schrift ? stilFlaechen(a, scheme) : []) {
            expect(contrastRatio(schrift!, f)!, `Akzent-Schrift auf ${f}`).toBeGreaterThanOrEqual(
              AKZENT_SCHRIFT_MINDESTKONTRAST
            );
          }

          // Border of the secondary action in the page header: 3:1 against background and card (WCAG 1.4.11).
          const rand = bedienelementRand(reihe);
          expect(contrastRatio(rand, grund)!, 'Rand gegen Grund').toBeGreaterThanOrEqual(
            BEDIENELEMENT_MINDESTKONTRAST
          );
          expect(contrastRatio(rand, karte)!, 'Rand gegen Karte').toBeGreaterThanOrEqual(
            BEDIENELEMENT_MINDESTKONTRAST
          );
        });
      }
    }
  }
});

describe('ein eigener Bereich erbt keinen fremden Stil', () => {
  it('„sachlich“ setzt im abgeschlossenen Bereich jedes Token auf `initial`, „weich“ nur die übrigen', () => {
    const sachlich = stilToCssVarsAbgeschlossen({ generation: 2 }, 'light');
    expect(Object.keys(sachlich).sort()).toEqual(STIL_TOKENS.map((t) => t.name).sort());
    expect(new Set(Object.values(sachlich))).toEqual(new Set(['initial']));
    const weich = stilToCssVarsAbgeschlossen({ generation: 2, stil: 'weich' }, 'dark');
    expect(weich['--abschnitt-rundung']).toBe('14px');
    expect(weich['--abschnitt-titel-gewicht']).toBe('initial');
  });
});
