// @vitest-environment node
import { describe, it, expect } from 'vitest';
import { readFileSync, readdirSync, statSync } from 'node:fs';
import { join, relative, resolve } from 'node:path';
import { ABSCHNITTSKARTE_TYPEN } from '@morfira/builder-shared';
import { ABSCHNITT_TOKENS, GEN1_FLAECHEN_FUER_WAECHTER } from '../features/elements/abschnitt.js';

/**
 * GUARD for ADR 0479 (“Abschnittskarte” = section card) — the token side.
 *
 * 1. **Every token has a consumer, and all read it with the same fallback** — the value of the
 *    “sachlich” (plain) style. The style control (AP 2.4) only swaps values; a consumer with a
 *    different fallback would look different from its neighbors when no style is set.
 * 2. **No token is set in the source.** They are set later on the app wrapper
 *    (`appearanceToCssVars`); a declaration via `var()` on a class would be computed where it
 *    stands (trap from ADR 0475: dark preview panel).
 * 3. **No element on the list carries its old surface itself.** The gen-1 surfaces now exist only in
 *    `abschnitt.tsx` (legacy protection in one place); otherwise a fixed surface would sit next to
 *    the card in generation 2.
 * 4. **The remaining elements with the same old card** are on an exception list that may only
 *    shrink — they follow with a look of their own.
 */

const SRC = resolve(process.cwd(), 'src');
const ELEMENTE = join(SRC, 'features/elements');
const REGISTRY = join(ELEMENTE, 'registry.ts');

function dateien(dir: string): string[] {
  const out: string[] = [];
  for (const name of readdirSync(dir)) {
    const p = join(dir, name);
    if (statSync(p).isDirectory()) {
      if (name === '__tests__' || name === 'node_modules') continue;
      out.push(...dateien(p));
    } else if (/\.(ts|tsx)$/.test(name) && !/\.test\.(ts|tsx)$/.test(name)) {
      out.push(p);
    }
  }
  return out;
}
const QUELLEN = dateien(SRC).map((p) => ({ p, text: readFileSync(p, 'utf-8') }));
const rel = (p: string) => relative(SRC, p);

/** How a fallback appears in a Tailwind class: spaces as underscores. */
const alsKlasse = (wert: string) => wert.replace(/ /g, '_');

describe('Tokens der Abschnittskarte', () => {
  it('jedes Token hat mindestens einen Abnehmer — mit dem Rückfall des Stils „sachlich“', () => {
    for (const { name, rueckfall } of ABSCHNITT_TOKENS) {
      const lesen = `var(${name},${alsKlasse(rueckfall)})`;
      const abnehmer = QUELLEN.filter((q) => q.text.includes(lesen)).map((q) => rel(q.p));
      expect(abnehmer.length, `${name}: niemand liest ${lesen}`).toBeGreaterThan(0);
    }
  });

  it('niemand liest ein Token mit einem anderen Rückfall', () => {
    const abweichend: string[] = [];
    for (const { name, rueckfall } of ABSCHNITT_TOKENS) {
      const soll = `var(${name},${alsKlasse(rueckfall)})`;
      for (const q of QUELLEN) {
        for (const m of q.text.matchAll(new RegExp(`var\\(${name},`, 'g'))) {
          if (!q.text.startsWith(soll, m.index)) abweichend.push(`${rel(q.p)}: ${name}`);
        }
      }
    }
    expect(abweichend).toEqual([]);
  });

  it('kein unbekanntes `--abschnitt-…`-Token, und keines wird im Quelltext gesetzt', () => {
    const bekannt = new Set<string>(ABSCHNITT_TOKENS.map((t) => t.name));
    const fremd: string[] = [];
    const gesetzt: string[] = [];
    for (const q of QUELLEN) {
      for (const m of q.text.matchAll(/--abschnitt-[a-z-]+[a-z]/g)) {
        if (!bekannt.has(m[0])) fremd.push(`${rel(q.p)}: ${m[0]}`);
      }
      // A declaration: `[--abschnitt-x:…]` in a class or `'--abschnitt-x':` as a style.
      for (const m of q.text.matchAll(/(\[|['"])(--abschnitt-[a-z-]+|--seitengrund)(\]|['"])?:/g)) {
        gesetzt.push(`${rel(q.p)}: ${m[2]}`);
      }
    }
    expect(fremd).toEqual([]);
    expect(gesetzt).toEqual([]);
  });
});

/** `registerElement({ type: 'x', component: lazy(() => import('./x/XElement.js')) … })` */
function registrierungen(): Map<string, string> {
  const quelle = readFileSync(REGISTRY, 'utf-8');
  const out = new Map<string, string>();
  for (const block of quelle.matchAll(/registerElement\(\{([\s\S]*?)\n\}\);/g)) {
    const typ = /type:\s*'([^']+)'/.exec(block[1] ?? '')?.[1];
    const pfad = /import\('\.\/([^']+)\.js'\)/.exec(block[1] ?? '')?.[1];
    if (typ && pfad) out.set(typ, join(ELEMENTE, `${pfad}.tsx`));
  }
  return out;
}

/**
 * Elements that carry the same old card but are not (yet) on the list — as of
 * 2026-11-19 after AP 1.3. They do not appear in the demo apps and were not checked in the image;
 * they follow with their own packages (tile family AP 2.2) or when the occasion arises. Whoever
 * converts one removes it here.
 */
const NOCH_ALTE_KARTE = [
  'ai-chat/AiChatElement.tsx',
  'ai-summary/AiSummaryElement.tsx',
  'comparison/ComparisonElement.tsx',
  'detail-card/DetailCardElement.tsx',
  'gauge/GaugeElement.tsx',
  'knowledge/KnowledgeElement.tsx',
  'sankey/SankeyElement.tsx',
  'sparkline/SparklineElement.tsx',
  'swimlane/SwimlaneElement.tsx',
  'tree/TreeElement.tsx',
];
/** Drift anchor: the list may only get shorter (ADR 0495 removed state, progress, history). */
const HOECHSTENS = 10;

describe('Elemente der Liste tragen keine eigene feste Fläche neben der Karte', () => {
  const reg = registrierungen();

  it('kennt eine Datei für jeden Typ der Liste', () => {
    for (const typ of Object.keys(ABSCHNITTSKARTE_TYPEN)) {
      expect(reg.get(typ), typ).toBeDefined();
    }
  });

  it('kein Element der Liste nennt eine Gen-1-Fläche selbst — und jedes nimmt die Karte', () => {
    const verstoesse: string[] = [];
    const ohneKarte: string[] = [];
    for (const typ of Object.keys(ABSCHNITTSKARTE_TYPEN)) {
      const datei = reg.get(typ)!;
      const text = readFileSync(datei, 'utf-8');
      // The tile card must no longer appear in any element on the list; the form surface only not in
      // the form (a collapsible menu carries the same classes elsewhere, not a card).
      const alte = [
        GEN1_FLAECHEN_FUER_WAECHTER.karte,
        ...(typ === 'record-form' ? [GEN1_FLAECHEN_FUER_WAECHTER.formular] : []),
      ];
      for (const alt of alte) {
        if (text.includes(alt)) verstoesse.push(`${typ}: ${alt}`);
      }
      if (!/useAbschnittskarte\(|useEigeneKarte\(/.test(text)) ohneKarte.push(typ);
      // Elements with a card of their own put the marker on their root element — themselves or via the
      // shared tile (`attribut={karte.attribut}`, `kpi/Kachel.tsx` spreads it; ADR 0484).
      if (
        /useEigeneKarte\(/.test(text) &&
        !text.includes('{...karte.attribut}') &&
        !text.includes('attribut={karte.attribut}')
      ) {
        ohneKarte.push(`${typ} (ohne Markierung)`);
      }
    }
    expect(verstoesse).toEqual([]);
    expect(ohneKarte).toEqual([]);
  });

  it('die alte Karte steht sonst nur in der Ausnahmeliste — und die wird nur kürzer', () => {
    const karte = GEN1_FLAECHEN_FUER_WAECHTER.karte;
    const mitAlterKarte = dateien(ELEMENTE)
      .filter((p) => !p.endsWith('abschnitt.tsx'))
      .filter((p) => readFileSync(p, 'utf-8').includes(karte))
      .map((p) => relative(ELEMENTE, p))
      .sort();
    expect(mitAlterKarte).toEqual([...NOCH_ALTE_KARTE].sort());
    expect(NOCH_ALTE_KARTE.length).toBeLessThanOrEqual(HOECHSTENS);
  });
});
