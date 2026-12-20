// @vitest-environment node
import { describe, it, expect } from 'vitest';
import { readFileSync, readdirSync, statSync } from 'node:fs';
import { join, relative, resolve } from 'node:path';
import {
  NEUTRAL_RAMPS,
  STIL_TOKENS,
  appearanceToCssVars,
  bedienelementRand,
  stilToCssVars,
  toComparableHex,
} from '@morfira/builder-shared';
import { ABSCHNITT_TOKENS } from '../features/elements/abschnitt.js';
import { KACHEL_TOKENS } from '../features/elements/kpi/Kachel.js';
import { EINGABE_G2, FORMULAR_TOKENS } from '../features/elements/record-form/formular-optik.js';
import { BEDIENELEMENT_RAND } from '../features/elements/bedienelement.js';

/**
 * GUARD for ADR 0488 (“Stil am Theme” (style on the theme)) — pattern `table-looks`/
 * `abschnittskarte-tokens.test.ts`, in both directions:
 *
 * 1. **Every token the style control knows has a consumer** — and with exactly the fallback
 *    of “sachlich” (plain) (`STIL_TOKENS[].sachlich`). A token without a consumer would be a dummy; a consumer
 *    with a different fallback would look different without a style than its neighbors.
 * 2. **Every style token that is read is in the table** — then “weich” (soft) sets it (or explicitly
 *    carries the common fallback). A new token that a building block reads without the
 *    control knowing about it would show up here.
 * 3. The token lists of the building blocks (card, tile, form) say the same as the table.
 * 4. What “weich” sets is in the table (no token out of nowhere).
 * 5. The border of the second action in the page header and of the input fields (ADR 0495, B1) is the step
 *    that `stil.test.ts` computes 3:1 against.
 */

const SRC = resolve(process.cwd(), 'src');

function dateien(dir: string): string[] {
  const out: string[] = [];
  for (const name of readdirSync(dir)) {
    const p = join(dir, name);
    if (statSync(p).isDirectory()) {
      if (name === '__tests__' || name === 'node_modules') continue;
      out.push(...dateien(p));
    } else if (/\.(ts|tsx|css)$/.test(name) && !/\.test\.(ts|tsx)$/.test(name)) {
      out.push(p);
    }
  }
  return out;
}
const QUELLEN = dateien(SRC).map((p) => ({ p, text: readFileSync(p, 'utf-8') }));
const rel = (p: string) => relative(SRC, p);
const alsKlasse = (wert: string) => wert.replace(/ /g, '_');

/** The families that the style control occupies. */
const STIL_FAMILIE =
  /^--(abschnitt-|seitentitel-|seitenzweck-|bedienelement-|seitengrund$|plakette-|ton-toenung$|ton-kante$|kachel-|formular-gruppe-)/;
/**
 * Read tokens of these families that are **not** a style token — with a reason. May only shrink.
 * (`--raster-abstand` does not belong in the families above and is only here for explanation: It sets the
 * grid itself from `layout.gap`, the style deliberately does not change the grid gap — ADR 0488.)
 */
const KEIN_STIL_TOKEN: ReadonlyArray<string> = [];

describe('Stil-Tokens: jedes Token hat einen Abnehmer, jeder Abnehmer ein Token', () => {
  it('jedes Token der Tabelle wird gelesen — mit dem Rückfall von „sachlich“', () => {
    for (const { name, sachlich } of STIL_TOKENS) {
      const lesen = `var(${name},${alsKlasse(sachlich)})`;
      const abnehmer = QUELLEN.filter((q) => q.text.includes(lesen));
      expect(abnehmer.length, `${name}: niemand liest ${lesen}`).toBeGreaterThan(0);
    }
  });

  it('jedes gelesene Stil-Token steht in der Tabelle und wird überall mit demselben Rückfall gelesen', () => {
    const bekannt = new Map(
      STIL_TOKENS.map((t) => [t.name, `var(${t.name},${alsKlasse(t.sachlich)}`])
    );
    const fremd: string[] = [];
    const abweichend: string[] = [];
    for (const q of QUELLEN) {
      for (const m of q.text.matchAll(/var\((--[a-z0-9-]+),/g)) {
        const name = m[1]!;
        if (!STIL_FAMILIE.test(name) || KEIN_STIL_TOKEN.includes(name)) continue;
        const soll = bekannt.get(name);
        if (!soll) fremd.push(`${rel(q.p)}: ${name}`);
        else if (!q.text.startsWith(soll, m.index)) abweichend.push(`${rel(q.p)}: ${name}`);
      }
    }
    expect(fremd, 'gelesen, aber dem Stil-Regler unbekannt').toEqual([]);
    expect(abweichend, 'anderer Rückfall als „sachlich“').toEqual([]);
  });

  it('ein Token ohne Rückfall gibt es nicht (sonst wäre es ohne Stil leer)', () => {
    const ohne: string[] = [];
    for (const q of QUELLEN) {
      for (const m of q.text.matchAll(/var\((--[a-z0-9-]+)\)/g)) {
        if (STIL_FAMILIE.test(m[1]!)) ohne.push(`${rel(q.p)}: ${m[1]}`);
      }
    }
    expect(ohne).toEqual([]);
  });

  it('die Token-Listen der Bausteine stimmen mit der Tabelle überein', () => {
    const tabelle = new Map(STIL_TOKENS.map((t) => [t.name, t.sachlich]));
    for (const { name, rueckfall } of [...ABSCHNITT_TOKENS, ...KACHEL_TOKENS, ...FORMULAR_TOKENS]) {
      expect(tabelle.get(name), name).toBe(rueckfall);
    }
  });

  it('„weich“ setzt nur Tokens der Tabelle', () => {
    for (const scheme of ['light', 'dark'] as const) {
      const vars = stilToCssVars({ generation: 2, stil: 'weich', neutral: 'zinc' }, scheme);
      expect(Object.keys(vars).length).toBeGreaterThan(0);
      for (const k of Object.keys(vars)) expect(STIL_TOKENS.some((t) => t.name === k)).toBe(true);
    }
  });
});

describe('Rand der Bedienelemente: zweite Aktion im Seitenkopf (ADR 0488), Eingabefelder (ADR 0495)', () => {
  const kopf = readFileSync(
    join(SRC, 'features/elements/page-header/PageHeaderElement.tsx'),
    'utf8'
  );

  it('die Klasse liest hell `--content-subtle`, dunkel `--content-faint`', () => {
    expect(BEDIENELEMENT_RAND).toBe(
      'border-[color:var(--content-subtle)] dark:border-[color:var(--content-faint)]'
    );
  });

  it('die zweite Aktion trägt sie — nicht mehr `--edge-strong`', () => {
    expect(kopf).toMatch(/ZWEIT = `\$\{KNOPF\} \$\{BEDIENELEMENT_RAND\}/);
    expect(kopf).not.toMatch(/ZWEIT = `[^`]*border-edge-strong/);
  });

  it('das Eingabefeld der Generation 2 trägt sie — nicht mehr `--edge-strong` (B1, 1,47:1)', () => {
    expect(EINGABE_G2).toContain(BEDIENELEMENT_RAND);
    expect(EINGABE_G2).not.toContain('border-edge-strong');
  });

  it('beide Tokens sind die Stufe 500, gegen die der Kontrast-Wächter rechnet', () => {
    for (const reihe of Object.keys(NEUTRAL_RAMPS) as Array<keyof typeof NEUTRAL_RAMPS>) {
      const hell = appearanceToCssVars({ neutral: reihe }, 'light')['--content-subtle']!;
      const dunkel = appearanceToCssVars({ neutral: reihe }, 'dark')['--content-faint']!;
      expect(toComparableHex(hell)).toBe(bedienelementRand(reihe));
      expect(toComparableHex(dunkel)).toBe(bedienelementRand(reihe));
    }
  });
});
