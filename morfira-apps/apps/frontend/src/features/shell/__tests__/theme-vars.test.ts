// @vitest-environment node
import { describe, it, expect } from 'vitest';
import { appearanceStyle, safeLogoUrl, safeFontFamily, cascadeColorScheme } from '../theme-vars.js';

describe('appearanceStyle — Kaskade als Style-Objekt (ADR 0007/0091)', () => {
  it('bildet eine gültige Hex-Akzentfarbe auf die CSS-Variable ab', () => {
    // Since ADR 0475 the accent as text (`--accent-text`) and the chart series
    // (`--chart-1…8`) are added — checked in `akzent-schrift-und-diagramm.test.ts`.
    // Since ADR 0543 the first chart color is the line: `#ff7800` holds only 2.8:1 on white and
    // is darkened for lines and charts; an accent that carries stays (see below).
    const v = appearanceStyle(null, { accent: '#ff7800' }, 'light') as Record<string, string>;
    expect(v).toMatchObject({ '--app-accent': '#ff7800', '--accent-contrast': '#111827' });
    expect(v['--chart-1']).toBe(v['--accent-linie']);
    expect(v['--chart-1']).not.toBe('#ff7800');
    expect(appearanceStyle(null, { accent: '#2563eb' }, 'light')).toMatchObject({
      '--chart-1': '#2563eb',
      '--accent-linie': '#2563eb',
      '--accent-kante': 'transparent',
    });
  });

  it('liefert ein leeres Objekt ohne Erscheinungsbild — App rendert exakt wie heute', () => {
    expect(appearanceStyle(undefined, undefined, 'light')).toEqual({});
    expect(appearanceStyle(null, {}, 'dark')).toEqual({});
    expect(appearanceStyle(null, { logoUrl: 'https://x/logo.png' }, 'light')).toEqual({});
  });

  it('weist Nicht-Hex-Werte ab (kein freies CSS aus Daten)', () => {
    expect(appearanceStyle(null, { accent: 'red; background:url(x)' }, 'light')).toEqual({});
    expect(appearanceStyle(null, { accent: 'url(javascript:1)' }, 'light')).toEqual({});
    expect(appearanceStyle(null, { accent: '#12345' }, 'light')).toEqual({});
  });

  it('erbt von der Instanz, was die App nicht selbst sagt', () => {
    const style = appearanceStyle(
      { fontFamily: 'Arial', accent: '#2563eb' },
      { accent: '#059669' },
      'light'
    );
    expect(style).toMatchObject({ '--app-font': 'Arial', '--app-accent': '#059669' });
  });

  it('rechnet die neutrale Reihe je nach aktivem Schema', () => {
    const hell = appearanceStyle(null, { neutral: 'stone' }, 'light') as Record<string, string>;
    const dunkel = appearanceStyle(null, { neutral: 'stone' }, 'dark') as Record<string, string>;
    expect(hell['--surface']).toBe('#ffffff');
    expect(dunkel['--surface']).not.toBe('#ffffff');
    expect(hell['--content']).not.toBe(dunkel['--content']);
  });
});

describe('safeLogoUrl (G5)', () => {
  it('allows http(s) and data:image URLs', () => {
    expect(safeLogoUrl({ logoUrl: 'https://cdn.example/logo.svg' })).toBe(
      'https://cdn.example/logo.svg'
    );
    expect(safeLogoUrl({ logoUrl: 'data:image/png;base64,AAAA' })).toBe(
      'data:image/png;base64,AAAA'
    );
  });

  it('rejects other schemes and empty values', () => {
    expect(safeLogoUrl({ logoUrl: 'javascript:alert(1)' })).toBeNull();
    expect(safeLogoUrl({ logoUrl: 'data:text/html,<b>x</b>' })).toBeNull();
    expect(safeLogoUrl({ logoUrl: '  ' })).toBeNull();
    expect(safeLogoUrl(undefined)).toBeNull();
  });
});

describe('safeFontFamily + Schrift-Variable (G5)', () => {
  it('bildet einen gültigen Schriftstapel auf --app-font ab', () => {
    expect(appearanceStyle(null, { fontFamily: 'Inter, system-ui, sans-serif' }, 'light')).toEqual({
      '--app-font': 'Inter, system-ui, sans-serif',
    });
    expect(safeFontFamily({ fontFamily: '"Helvetica Neue", Arial' })).toBe(
      '"Helvetica Neue", Arial'
    );
  });

  it('weist Schriftangaben mit CSS-Injektionszeichen ab', () => {
    expect(safeFontFamily({ fontFamily: 'Inter; background:url(x)' })).toBeNull();
    expect(safeFontFamily({ fontFamily: 'a{}b' })).toBeNull();
    expect(safeFontFamily(undefined)).toBeNull();
  });
});

describe('cascadeColorScheme (G5/ADR 0091)', () => {
  it('liefert nur eine echte Wahl — die App schlägt die Instanz', () => {
    expect(cascadeColorScheme(null, { colorScheme: 'dark' })).toBe('dark');
    expect(cascadeColorScheme({ colorScheme: 'dark' }, {})).toBe('dark');
    expect(cascadeColorScheme({ colorScheme: 'dark' }, { colorScheme: 'light' })).toBe('light');
    expect(cascadeColorScheme(null, { colorScheme: 'system' })).toBeNull();
    expect(cascadeColorScheme(null, {})).toBeNull();
    expect(cascadeColorScheme(undefined, undefined)).toBeNull();
  });
});
