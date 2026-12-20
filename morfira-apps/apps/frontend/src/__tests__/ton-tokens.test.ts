// @vitest-environment node
import { describe, it, expect } from 'vitest';
import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { BUNTE_TOENE, TOENE, TON_FARBEN, TON_STIL } from '@morfira/builder-shared';
import { tonKlassen } from '../features/elements/ton.js';
import { KACHEL_TOKENS } from '../features/elements/kpi/Kachel.js';

/**
 * GUARD for ADR 0484 — the tone tokens hang on a table.
 *
 * 1. `index.css` declares, per colorful tone, `--ton-<ton>` and `--ton-<ton>-schrift` with **exactly** the
 *    steps from `TON_FARBEN` (light under `:root`, dark under `.dark`) — the contrast guard
 *    (`builder-shared` `ton.test.ts`) computes against these steps. Changing a step in only one place would mean
 *    checking a contrast that nobody sees.
 * 2. A tone's classes read only **its** tokens; the style tokens with the fallback “sachlich” (plain).
 * 3. Every tile token has a consumer in `Kachel.tsx`/`ton.ts`, with exactly its fallback.
 */

const SRC = join(__dirname, '..');
const css = readFileSync(join(SRC, 'index.css'), 'utf8');
const quelle = (datei: string) => readFileSync(join(SRC, datei), 'utf8');

/** The declarations of a tone in the block that begins with `kopf` and sets the token `--ton-kritisch`. */
function block(kopf: ':root' | '.dark'): string {
  const treffer = [...css.matchAll(/(:root|\.dark) \{[^}]*\}/g)].find(
    (m) => m[1] === kopf && m[0].includes('--ton-kritisch:')
  );
  if (!treffer) throw new Error(`Block ${kopf} mit Ton-Tokens fehlt`);
  return treffer[0];
}

describe('index.css ↔ TON_FARBEN', () => {
  for (const [kopf, schema] of [
    [':root', 'hell'],
    ['.dark', 'dunkel'],
  ] as const) {
    it(`${kopf}: jede Stufe wie in der Tabelle`, () => {
      const b = block(kopf);
      for (const ton of BUNTE_TOENE) {
        const [grund, schrift] = TON_FARBEN[ton][schema].stufen;
        expect(b, `${ton} ${schema}`).toContain(`--ton-${ton}: var(--color-${grund});`);
        expect(b, `${ton}-schrift ${schema}`).toContain(
          `--ton-${ton}-schrift: var(--color-${schrift});`
        );
      }
    });
  }
  it('neutral hat kein eigenes Token — es liest die neutrale Reihe der App', () => {
    expect(css).not.toContain('--ton-neutral');
  });
});

describe('Ton-Klassen', () => {
  for (const ton of BUNTE_TOENE) {
    it(`${ton} liest nur seine eigenen Tokens, Stil-Tokens mit Rückfall „sachlich“`, () => {
      const alle = Object.values(tonKlassen(ton)).join(' ');
      const fremde = TOENE.filter((t) => t !== ton).filter((t) => alle.includes(`--ton-${t})`));
      expect(fremde).toEqual([]);
      for (const m of alle.matchAll(/var\(--ton-toenung,([^)]+)\)/g)) {
        expect(m[1]).toBe(`${TON_STIL.sachlich.toenung}%`);
      }
      expect(tonKlassen(ton).plakette).toContain(`_${TON_STIL.sachlich.plakette}%`);
    });
  }
  it('Kante und Fläche nur für kritisch und Warnung', () => {
    expect(tonKlassen('kritisch').kante).not.toBe('');
    expect(tonKlassen('warnung').kachel).not.toBe('');
    for (const ton of ['gut', 'info', 'neutral'] as const) {
      expect(tonKlassen(ton).kachel).toBe('');
      expect(tonKlassen(ton).kante).toBe('');
    }
  });
});

describe('Kachel-Tokens haben Abnehmer mit ihrem Rückfall', () => {
  const kachel = quelle('features/elements/kpi/Kachel.tsx') + quelle('features/elements/ton.ts');
  for (const t of KACHEL_TOKENS) {
    it(t.name, () => {
      const rueckfall = t.rueckfall.replace(/ /g, '_');
      expect(kachel).toContain(`var(${t.name},${rueckfall})`);
    });
  }
  it('die Kante liest die sachliche Breite', () => {
    expect(quelle('features/elements/kpi/Kachel.tsx')).toContain(
      `w-[var(--ton-kante,${TON_STIL.sachlich.kante}px)]`
    );
  });
});
