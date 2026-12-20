import { readdirSync, readFileSync, statSync } from 'node:fs';
import { join, resolve } from 'node:path';
import { describe, expect, it } from 'vitest';

/**
 * Guard for ADR 0455: the **form** of every bundle under `bundles/` (excluding folders with `_` at the
 * start) — the bundle of the built-in parts and every future one.
 *
 * - **Order unambiguous:** if a variable carries `sortOrder`, it is its position in the array. Six times
 *   `sortOrder: 0` in Knowledge reset the order on reconciliation (N1); the import now takes the index
 *   anyway, the bundle should say the same.
 * - **One order key per page:** only `sortOrder` (which the import reads), no `sort_order`
 *   beside it — two keys for one thing drift.
 * - **Every element has `sort_order`:** without it the factory state fell to 0 (page `betrieb`).
 * - **Every page has a phone layout** with exactly the elements of the desktop layout (N6, variant A):
 *   without `mobile` the 12-column grid stays at 390 px with a good 20 px per column.
 *
 * The note administration's sources on the input “Wissensbasis” (knowledge base) (N4, here with `skipEmptyQuery`)
 * are checked since ADR 0457 (N7) by `bausteine-fuer-seiten-buendel.test.ts`: they ask through operations with
 * a required parameter and also wait after clearing.
 */

const BUNDLES = resolve(import.meta.dirname, '../../../../bundles');

interface Element {
  ref_name?: string;
  sort_order?: unknown;
}
interface Layout {
  items?: Array<{ elementId: number }>;
}
interface Seite {
  slug: string;
  sortOrder?: number;
  elements: Element[];
  layouts?: Record<string, Layout>;
  [k: string]: unknown;
}
interface Buendel {
  variables?: Array<{ key: string; sortOrder?: number }>;
  pages: Seite[];
}

function buendel(): Array<[string, Buendel]> {
  const out: Array<[string, Buendel]> = [];
  for (const ordner of readdirSync(BUNDLES)) {
    if (ordner.startsWith('_')) continue;
    const pfad = join(BUNDLES, ordner);
    if (!statSync(pfad).isDirectory()) continue;
    for (const datei of readdirSync(pfad).filter((d) => d.endsWith('.json'))) {
      out.push([
        `${ordner}/${datei}`,
        JSON.parse(readFileSync(join(pfad, datei), 'utf8')) as Buendel,
      ]);
    }
  }
  return out;
}

const alle = buendel();
const ids = (l: Layout | undefined) => (l?.items ?? []).map((i) => i.elementId);

describe('Form der Bündel (ADR 0455)', () => {
  it('findet die Bündel der Bestandteile', () => {
    expect(alle.map(([n]) => n)).toEqual(
      expect.arrayContaining(['core-console/core-console.json', 'wissen/wissen.json'])
    );
  });

  describe.each(alle)('%s', (_name, b) => {
    it('Variablen: sortOrder, wo vorhanden, ist die Stelle im Array', () => {
      const falsch = (b.variables ?? [])
        .map((v, i) => ({ key: v.key, sortOrder: v.sortOrder, i }))
        .filter((v) => v.sortOrder !== undefined && v.sortOrder !== v.i);
      expect(falsch).toEqual([]);
    });

    it('Seiten: nur sortOrder, kein zweiter Schlüssel sort_order', () => {
      expect(b.pages.filter((p) => 'sort_order' in p).map((p) => p.slug)).toEqual([]);
      expect(b.pages.filter((p) => typeof p.sortOrder !== 'number').map((p) => p.slug)).toEqual([]);
    });

    it('jedes Element trägt sort_order', () => {
      const ohne = b.pages.flatMap((p) =>
        p.elements
          .map((e, i) => ({ seite: p.slug, ref: e.ref_name ?? `#${i}`, s: e.sort_order }))
          .filter((e) => typeof e.s !== 'number')
          .map((e) => `${e.seite}/${e.ref}`)
      );
      expect(ohne).toEqual([]);
    });

    it('jede Seite hat ein Telefon-Layout mit denselben Elementen wie das Desktop-Layout', () => {
      const abweichend = b.pages
        .filter((p) => {
          const desktop = ids(p.layouts?.['default']).sort((x, y) => x - y);
          const mobil = ids(p.layouts?.['mobile']).sort((x, y) => x - y);
          return !p.layouts?.['mobile'] || JSON.stringify(desktop) !== JSON.stringify(mobil);
        })
        .map((p) => p.slug);
      expect(abweichend).toEqual([]);
    });
  });
});
