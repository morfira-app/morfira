// @vitest-environment node
import { describe, it, expect } from 'vitest';
import { readFileSync } from 'node:fs';
import { resolve } from 'node:path';
import { NEUTRAL_RAMPS, appearanceToCssVars } from '@morfira/builder-shared';

/**
 * Guard for the token layer (ADR 0091): the resolver and `index.css` must mean the **same**
 * colors.
 *
 * The reason is not a cosmetic flaw but an operations case: `index.css` supplies the default
 * for every app **without** an appearance, the resolver the values for every app **with** one. If
 * the two drift apart, the UI jumps when the base tone “Grau” (gray) is set — that is, exactly when
 * someone explicitly wanted to change nothing.
 */

const CSS = readFileSync(resolve(process.cwd(), 'src/index.css'), 'utf-8');

/** Read the `--token: var(--color-<row>-<step>)` assignments of a block. */
function tokenBlock(startPattern: RegExp): Record<string, string> {
  const start = CSS.search(startPattern);
  expect(start).toBeGreaterThan(-1);
  const block = CSS.slice(start, CSS.indexOf('}', start));
  const out: Record<string, string> = {};
  for (const [, token, wert] of block.matchAll(/(--[a-z-]+):\s*var\(--color-([a-z0-9-]+)\)/g)) {
    out[token!] = wert!;
  }
  return out;
}

describe('index.css und der Resolver meinen dieselben Farben', () => {
  const faelle = [
    { scheme: 'light' as const, pattern: /^\s*:root \{$/m },
    { scheme: 'dark' as const, pattern: /^\s*\.dark \{$/m },
  ];

  for (const { scheme, pattern } of faelle) {
    it(`stimmt im Schema „${scheme}" überein`, () => {
      const ausCss = tokenBlock(pattern);
      const ausResolver = appearanceToCssVars({ neutral: 'gray' }, scheme) as Record<
        string,
        string
      >;

      expect(Object.keys(ausCss).length).toBeGreaterThanOrEqual(10);
      for (const [token, quelle] of Object.entries(ausCss)) {
        const erwartet =
          quelle === 'white' ? '#ffffff' : NEUTRAL_RAMPS.gray[Number(quelle.replace('gray-', ''))];
        expect(erwartet, `${token} verweist auf --color-${quelle}`).toBeDefined();
        expect(ausResolver[token], `${token} (${scheme})`).toBe(erwartet);
      }
    });
  }

  it('die Tabellen-Vorgaben in index.css sind der aufgelöste Standard-Stil', () => {
    // The purpose: without a configured appearance `index.css` renders, with one the
    // resolver. If the two mean different colors for the **same** style, the table jumps
    // the moment someone explicitly picks the default.
    const STANDARD = {
      neutral: 'gray',
      density: 'normal',
      table: {
        grid: 'horizontal',
        zebra: 'off',
        header: 'filled',
        rowHover: 'subtle',
        numberFont: 'proportional',
      },
    } as const;
    const faelle = [
      { scheme: 'light' as const, ramp: 'gray-50', dunkel: false },
      { scheme: 'dark' as const, ramp: 'gray-900', dunkel: true },
    ];
    for (const { scheme, dunkel } of faelle) {
      const v = appearanceToCssVars(STANDARD, scheme) as Record<string, string>;
      expect(v['--table-row-py']).toBe('0.5rem');
      expect(v['--table-zebra']).toBe('transparent');
      expect(v['--table-col-shadow']).toBe('none');
      expect(v['--table-num-font']).toBe('normal');
      expect(v['--table-row-line']).toBe(NEUTRAL_RAMPS.gray[dunkel ? 700 : 100]);
      expect(v['--table-hover']).toBe(NEUTRAL_RAMPS.gray[dunkel ? 700 : 50]);
      expect(v['--table-header-bg']).toBe(NEUTRAL_RAMPS.gray[dunkel ? 900 : 50]);
    }

    // And the same steps are in index.css as the default.
    const cssStandard = CSS.slice(CSS.indexOf('--table-row-py'));
    for (const [token, stufe] of [
      ['--table-row-line', 'gray-100'],
      ['--table-hover', 'gray-50'],
      ['--table-header-bg', 'gray-50'],
    ] as const) {
      expect(cssStandard, `${token} in index.css`).toContain(`${token}: var(--color-${stufe})`);
    }
  });

  it('deckt jedes Token aus index.css ab — ein neues darf nicht still fehlen', () => {
    const ausCss = Object.keys(tokenBlock(/^\s*:root \{$/m)).sort();
    const ausResolver = Object.keys(
      appearanceToCssVars({ neutral: 'gray' }, 'light') as Record<string, string>
    ).sort();
    expect(ausResolver).toEqual(ausCss);
  });
});
