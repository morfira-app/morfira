import { describe, it, expect } from 'vitest';
import {
  APPEARANCE_PRESETS,
  checkAppearanceContrast,
  oklchToHex,
  presetToAppearance,
  safeCssColor,
  safeCssLength,
  toComparableHex,
  NEUTRAL_RAMPS,
  appearanceColorScheme,
  appearanceToCssVars,
  bestContrastOn,
  contrastRatio,
  findAppearancePreset,
  mixHex,
  resolveAppearance,
} from '../appearance.js';

describe('appearanceToCssVars — die Zusage aus ADR 0007', () => {
  it('liefert nichts, wenn nichts eingestellt ist (App rendert exakt wie vorher)', () => {
    expect(appearanceToCssVars(undefined, 'light')).toEqual({});
    expect(appearanceToCssVars({}, 'light')).toEqual({});
    expect(appearanceToCssVars({ logoUrl: 'https://x/logo.png' }, 'dark')).toEqual({});
  });

  it('setzt nur, was ausdrücklich gewählt wurde', () => {
    expect(appearanceToCssVars({ fontFamily: 'Arial' }, 'light')).toEqual({
      '--app-font': 'Arial',
    });
  });

  it('weist freie CSS-Werte ab — kein freies CSS aus Daten', () => {
    expect(appearanceToCssVars({ accent: 'red; background:url(x)' }, 'light')).toEqual({});
    expect(appearanceToCssVars({ accent: 'url(javascript:1)' }, 'light')).toEqual({});
    expect(appearanceToCssVars({ accent: '#12345' }, 'light')).toEqual({});
    expect(appearanceToCssVars({ fontFamily: 'Inter; background:url(x)' }, 'light')).toEqual({});
    expect(appearanceToCssVars({ fontFamily: 'a{}b' }, 'light')).toEqual({});
  });

  it('leitet zur Akzentfarbe die lesbare Gegenfarbe ab', () => {
    // Dark blue carries white text, light yellow does not — that is the whole point.
    // Since ADR 0475, accent as text and the chart series are added (separate block below).
    expect(appearanceToCssVars({ accent: '#2563eb' }, 'light')).toMatchObject({
      '--app-accent': '#2563eb',
      '--accent-contrast': '#ffffff',
    });
    expect(appearanceToCssVars({ accent: '#ffff00' }, 'light')['--accent-contrast']).toBe(
      '#111827'
    );
  });

  it('unbekannte neutrale Reihe wirkt wie „nicht gesetzt"', () => {
    expect(appearanceToCssVars({ neutral: 'regenbogen' as never }, 'light')).toEqual({});
  });
});

describe('neutrale Reihen', () => {
  it('kehren Flächen und Text im dunklen Schema um', () => {
    const hell = appearanceToCssVars({ neutral: 'slate' }, 'light');
    const dunkel = appearanceToCssVars({ neutral: 'slate' }, 'dark');
    expect(hell['--surface']).toBe('#ffffff');
    expect(dunkel['--surface']).toBe(NEUTRAL_RAMPS.slate[800]);
    expect(hell['--content']).toBe(NEUTRAL_RAMPS.slate[900]);
    expect(dunkel['--content']).toBe(NEUTRAL_RAMPS.slate[100]);
  });

  it('liefern in beiden Schemata denselben Satz von zehn Tokens', () => {
    const erwartet = [
      '--surface',
      '--surface-sunken',
      '--surface-muted',
      '--content',
      '--content-strong',
      '--content-muted',
      '--content-subtle',
      '--content-faint',
      '--edge',
      '--edge-strong',
    ];
    for (const scheme of ['light', 'dark'] as const) {
      expect(Object.keys(appearanceToCssVars({ neutral: 'zinc' }, scheme)).sort()).toEqual(
        [...erwartet].sort()
      );
    }
  });

  it('haben alle vier Reihen dieselben Stufen', () => {
    const stufen = Object.keys(NEUTRAL_RAMPS.gray).sort();
    for (const reihe of Object.values(NEUTRAL_RAMPS)) {
      expect(Object.keys(reihe).sort()).toEqual(stufen);
    }
  });
});

describe('Tabellen-Stil (ADR 0092, Baustein 3)', () => {
  it('setzt nichts, solange nichts gewählt ist', () => {
    expect(appearanceToCssVars({ neutral: 'gray' }, 'light')['--table-row-py']).toBeUndefined();
    expect(appearanceToCssVars({}, 'light')).toEqual({});
  });

  it('leitet die Zeilenhöhe aus der Dichte ab — die Tabelle schlägt die Grundeinstellung', () => {
    expect(appearanceToCssVars({ density: 'comfortable' }, 'light')['--table-row-py']).toBe(
      '0.75rem'
    );
    expect(
      appearanceToCssVars({ density: 'comfortable', table: { density: 'compact' } }, 'light')[
        '--table-row-py'
      ]
    ).toBe('0.25rem');
  });

  it('schaltet Trennlinien, ohne dass ein Element die Farbe kennen muss', () => {
    const keine = appearanceToCssVars({ table: { grid: 'none' } }, 'light');
    expect(keine['--table-row-line']).toBe('transparent');
    // Explicitly `none` and not “transparent shadow”: otherwise every computed style would hold an
    // entry, and “nothing set” could not be told apart from “set”.
    expect(keine['--table-col-shadow']).toBe('none');

    const waagerecht = appearanceToCssVars({ table: { grid: 'horizontal' } }, 'light');
    expect(waagerecht['--table-row-line']).toBe(NEUTRAL_RAMPS.gray[100]);
    expect(waagerecht['--table-col-shadow']).toBe('none');

    const beide = appearanceToCssVars({ table: { grid: 'both' } }, 'dark');
    expect(beide['--table-col-shadow']).toBe(`inset -1px 0 0 ${NEUTRAL_RAMPS.gray[700]}`);
  });

  it('trennt Zebra-Farbe und Zebra-Schalter', () => {
    const an = appearanceToCssVars({ table: { zebra: 'rows' } }, 'light');
    expect(an['--table-zebra']).toBe('var(--table-zebra-on)');
    expect(an['--table-zebra-on']).toContain('color-mix');

    const aus = appearanceToCssVars({ table: { zebra: 'off' } }, 'light');
    expect(aus['--table-zebra']).toBe('transparent');
    // The color stays set anyway — otherwise a single element could not turn the zebra on without
    // knowing it itself.
    expect(aus['--table-zebra-on']).toContain('color-mix');
  });

  it('kennt drei Kopfzeilen und drei Hover-Stärken', () => {
    expect(appearanceToCssVars({ table: { header: 'plain' } }, 'light')['--table-header-bg']).toBe(
      'var(--surface)'
    );
    expect(appearanceToCssVars({ table: { header: 'filled' } }, 'light')['--table-header-bg']).toBe(
      NEUTRAL_RAMPS.gray[50]
    );
    expect(appearanceToCssVars({ table: { header: 'strong' } }, 'dark')['--table-header-bg']).toBe(
      NEUTRAL_RAMPS.gray[800]
    );
    expect(appearanceToCssVars({ table: { rowHover: 'off' } }, 'light')['--table-hover']).toBe(
      'transparent'
    );
    expect(appearanceToCssVars({ table: { rowHover: 'clear' } }, 'light')['--table-hover']).toBe(
      NEUTRAL_RAMPS.gray[100]
    );
  });

  it('folgt der gewählten neutralen Reihe, nicht immer dem Grau', () => {
    expect(
      appearanceToCssVars({ neutral: 'stone', table: { grid: 'horizontal' } }, 'light')[
        '--table-row-line'
      ]
    ).toBe(NEUTRAL_RAMPS.stone[100]);
  });

  it('stellt Ziffern auf Wunsch bündig', () => {
    expect(
      appearanceToCssVars({ table: { numberFont: 'tabular' } }, 'light')['--table-num-font']
    ).toBe('tabular-nums');
    expect(
      appearanceToCssVars({ table: { numberFont: 'proportional' } }, 'light')['--table-num-font']
    ).toBe('normal');
  });
});

describe('resolveAppearance — die Kaskade (Baustein 2)', () => {
  it('App gewinnt feldweise über der Instanz, der Rest wird geerbt', () => {
    const instanz = { accent: '#111111', neutral: 'slate' as const, fontFamily: 'Arial' };
    const app = { accent: '#222222' };
    expect(resolveAppearance(instanz, app)).toEqual({
      accent: '#222222',
      neutral: 'slate',
      fontFamily: 'Arial',
    });
  });

  it('ein Preset belegt vor, sperrt aber nicht', () => {
    const aufgeloest = resolveAppearance(undefined, {
      preset: 'corporate-blue',
      accent: '#ff0000',
    });
    expect(aufgeloest.accent).toBe('#ff0000');
    expect(aufgeloest.neutral).toBe('slate');
    expect(aufgeloest.colorScheme).toBe('light');
  });

  it('das Preset der App schlägt die Einzelangaben der Instanz', () => {
    const instanz = { neutral: 'stone' as const };
    expect(resolveAppearance(instanz, { preset: 'calm-violet' }).neutral).toBe('zinc');
  });

  it('leere Werte erben statt zu überschreiben', () => {
    expect(resolveAppearance({ accent: '#123456' }, { accent: '' }).accent).toBe('#123456');
  });

  it('unbekanntes Preset ist kein Fehler — ein altes Bündel soll importierbar bleiben', () => {
    expect(resolveAppearance(undefined, { preset: 'gibt-es-nicht' })).toEqual({
      preset: 'gibt-es-nicht',
    });
  });

  it('mischt den Tabellen-Stil eine Ebene tief, statt ihn zu ersetzen', () => {
    const instanz = { table: { density: 'comfortable' as const, header: 'strong' as const } };
    const app = { table: { zebra: 'rows' as const } };
    // The app only turns the zebra on — the instance's density and header survive. Replacing would be
    // the trap a cascade falls into most easily.
    expect(resolveAppearance(instanz, app).table).toEqual({
      density: 'comfortable',
      header: 'strong',
      zebra: 'rows',
    });
  });

  it('ohne beide Ebenen bleibt sie leer', () => {
    expect(resolveAppearance(undefined, undefined)).toEqual({});
  });
});

describe('Presets', () => {
  it('sind vollständig und auffindbar', () => {
    for (const p of APPEARANCE_PRESETS) {
      expect(findAppearancePreset(p.key)).toBe(p);
      expect(p.accent).toMatch(/^#[0-9a-f]{6}$/i);
      expect(NEUTRAL_RAMPS[p.neutral]).toBeDefined();
    }
    expect(findAppearancePreset('gibt-es-nicht')).toBeUndefined();
  });

  it('tragen einen Akzent, der als Aktionsfläche lesbar ist (WCAG AA, 4,5:1)', () => {
    for (const p of APPEARANCE_PRESETS) {
      for (const akzent of [p.accent, p.accentDark]) {
        const gegen = bestContrastOn(akzent);
        expect(contrastRatio(akzent, gegen)!, `${p.key}/${akzent}`).toBeGreaterThanOrEqual(4.5);
      }
    }
  });

  it('bestehen die Kontrastprüfung in **beiden** Farbschemata', () => {
    // The reason for `accentDark`: before ADR 0093, three of the six presets failed in the respective
    // other scheme — `corporate-blue` reached 2.8:1 on the dark surface. A user who flipped the
    // dark-mode switch got a barely visible accent color.
    for (const p of APPEARANCE_PRESETS) {
      for (const b of checkAppearanceContrast(presetToAppearance(p.key))) {
        expect(b.ok, `${p.key} · ${b.scheme}/${b.key} = ${b.ratio}:1`).toBe(true);
      }
    }
  });

  it('bringen für beide Schemata einen Akzent mit', () => {
    for (const p of APPEARANCE_PRESETS) {
      expect(p.accentDark, p.key).toMatch(/^#[0-9a-f]{6}$/i);
      expect(appearanceToCssVars(presetToAppearance(p.key), 'dark')['--app-accent']).toBe(
        p.accentDark
      );
      expect(appearanceToCssVars(presetToAppearance(p.key), 'light')['--app-accent']).toBe(
        p.accent
      );
    }
  });
});

describe('Farbrechnen', () => {
  it('Kontrast nach WCAG: Schwarz auf Weiß ist 21:1', () => {
    expect(contrastRatio('#000000', '#ffffff')).toBeCloseTo(21, 5);
    expect(contrastRatio('#ffffff', '#ffffff')).toBeCloseTo(1, 5);
  });

  it('kennt Kurzform und weist Unfug ab', () => {
    expect(contrastRatio('#fff', '#000')).toBeCloseTo(21, 5);
    expect(contrastRatio('rot', '#000')).toBeNull();
    expect(mixHex('#ffffff', '#000000', 0.5)).toBe('#808080');
    expect(mixHex('nope', '#000000', 0.5)).toBeNull();
  });
});

describe('appearanceColorScheme', () => {
  it('gibt nur eine echte Wahl zurück — „system" heißt kein Wunsch', () => {
    expect(appearanceColorScheme({ colorScheme: 'dark' })).toBe('dark');
    expect(appearanceColorScheme({ colorScheme: 'light' })).toBe('light');
    expect(appearanceColorScheme({ colorScheme: 'system' })).toBeNull();
    expect(appearanceColorScheme({})).toBeNull();
    expect(appearanceColorScheme(undefined)).toBeNull();
  });
});

describe('oklch → Hex (ADR 0093)', () => {
  it('trifft die veröffentlichten Tailwind-Werte', () => {
    // The series are given as oklch, the WCAG formula calculates in sRGB. If the conversion drifts,
    // the contrast checker reports numbers that have nothing to do with the screen.
    expect(oklchToHex(NEUTRAL_RAMPS.gray[50]!)).toBe('#f9fafb');
    expect(oklchToHex(NEUTRAL_RAMPS.gray[100]!)).toBe('#f3f4f6');
    expect(oklchToHex(NEUTRAL_RAMPS.gray[900]!)).toBe('#101828');
    expect(oklchToHex(NEUTRAL_RAMPS.slate[800]!)).toBe('#1d293d');
  });

  it('weist ab, was keine oklch-Angabe ist', () => {
    expect(oklchToHex('#ffffff')).toBeNull();
    expect(oklchToHex('rot')).toBeNull();
    expect(oklchToHex('oklch(50%)')).toBeNull();
  });

  it('toComparableHex nimmt beide Formen und normalisiert die Kurzform', () => {
    expect(toComparableHex('#abc')).toBe('#aabbcc');
    expect(toComparableHex('#2563eb')).toBe('#2563eb');
    expect(toComparableHex(NEUTRAL_RAMPS.gray[900]!)).toBe('#101828');
    expect(toComparableHex(undefined)).toBeNull();
    expect(toComparableHex('irgendwas')).toBeNull();
  });
});

describe('checkAppearanceContrast (ADR 0093)', () => {
  it('schweigt, solange keine Akzentfarbe gesetzt ist', () => {
    // Deliberate: the neutral series are curated. A guard that nags about the shipped state gets
    // ignored after two days.
    expect(checkAppearanceContrast({})).toEqual([]);
    expect(checkAppearanceContrast({ neutral: 'stone' })).toEqual([]);
    expect(checkAppearanceContrast(undefined)).toEqual([]);
  });

  it('prüft beide Schemata und findet die blasse Hausfarbe', () => {
    const befunde = checkAppearanceContrast({ accent: '#ffe680' });
    // Three pairs per scheme: accent on the surface, text on it, accent as text (ADR 0475).
    expect(befunde).toHaveLength(6);
    expect(befunde.filter((b) => b.key === 'accentOnSurface' && !b.ok)).toHaveLength(1);
    // On white the pale yellow fails, on the dark surface it holds.
    expect(befunde.find((b) => b.scheme === 'light' && b.key === 'accentOnSurface')!.ok).toBe(
      false
    );
    expect(befunde.find((b) => b.scheme === 'dark' && b.key === 'accentOnSurface')!.ok).toBe(true);
  });

  it('folgt der Schwelle der Verwendung: 3:1 für die Fläche, 4,5:1 für die Schrift darauf', () => {
    const befunde = checkAppearanceContrast({ accent: '#2563eb' });
    expect(befunde.find((b) => b.key === 'accentOnSurface')!.required).toBe(3);
    expect(befunde.find((b) => b.key === 'accentLabel')!.required).toBe(4.5);
  });

  it('prüft im Dunkelmodus den dunklen Akzent, wenn es einen gibt', () => {
    const ohne = checkAppearanceContrast({ accent: '#2563eb' });
    const mit = checkAppearanceContrast({ accent: '#2563eb', accentDark: '#51a2ff' });
    expect(ohne.find((b) => b.scheme === 'dark' && b.key === 'accentOnSurface')!.ok).toBe(false);
    expect(mit.find((b) => b.scheme === 'dark' && b.key === 'accentOnSurface')!.ok).toBe(true);
  });
});

describe('safeCssColor / safeCssLength (ADR 0094)', () => {
  it('lässt durch, was eine Farbe ist', () => {
    for (const wert of [
      '#fff',
      '#2563eb',
      '#2563ebcc',
      'red',
      'transparent',
      'currentColor',
      'rgb(37, 99, 235)',
      'rgba(37,99,235,.5)',
      'hsl(220 90% 56%)',
      'oklch(55% 0.2 264)',
    ]) {
      expect(safeCssColor(wert), wert).toBe(wert);
    }
  });

  it('weist ab, was keine ist — auch das, was nur harmlos aussieht', () => {
    for (const wert of [
      'url(x)',
      'red; background:url(x)',
      'var(--app-accent)',
      'image-set("a.png")',
      'expression(alert(1))',
      '',
      '   ',
      42,
      null,
      undefined,
      'a'.repeat(80),
    ]) {
      expect(safeCssColor(wert as unknown), String(wert)).toBeNull();
    }
  });

  it('nimmt Längen in den üblichen Einheiten, auch mehrteilig', () => {
    for (const wert of ['0', '8px', '0.5rem', '50%', '4px 8px', '1px 2px 3px 4px', '-2px']) {
      expect(safeCssLength(wert), wert).toBe(wert);
    }
  });

  it('weist Längen ab, die Rechnung oder Funktion sind', () => {
    for (const wert of ['calc(100% - 8px)', '8px;color:red', 'var(--x)', '1 2 3 4 5', 'acht']) {
      expect(safeCssLength(wert), wert).toBeNull();
    }
  });
});
