import { describe, it, expect } from 'vitest';
import { readFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import { kindMapper } from '../routes/admin/pages.js';
import { remapElementChildren } from '../services/app-transfer.js';

const ROUTE = readFileSync(
  fileURLToPath(new URL('../routes/admin/pages.ts', import.meta.url)),
  'utf8'
);

/**
 * ADR 0133 — the case from the production instance. `PUT /pages/:pageId` deletes all elements and
 * creates them anew; the layout was rewritten, `config.children` was not. After saving in the
 * editor, the children of a dialog pointed to elements that no longer existed:
 *
 *   Filmdetails
 *     Element 8328 nicht gefunden
 *     Element 8330 nicht gefunden
 *     Element 8331 nicht gefunden
 *
 * — while the page carried the IDs 8338 ff. No message on saving; the damage was only noticed
 * when opening the popup, days later.
 */
describe('Container-Kinder überleben das Speichern einer Seite', () => {
  const alt = new Map([
    [8328, 'sammlung'],
    [8329, 'dialog_2'],
    [8330, 'tmdb'],
    [8331, 'poster'],
  ]);
  const neu = new Map([
    ['sammlung', 8338],
    ['dialog_2', 8339],
    ['tmdb', 8340],
    ['poster', 8341],
  ]);

  it('zieht die Kinder über den Ref-Namen nach — der echte Fall', () => {
    const config = remapElementChildren(
      { title: 'Filmdetails', children: [8328, 8330, 8331] },
      kindMapper(alt, neu)
    );
    expect(config['children']).toEqual([8338, 8340, 8341]);
  });

  it('behält die Reihenfolge — sie ist die Anordnung im Container', () => {
    const config = remapElementChildren({ children: [8331, 8328] }, kindMapper(alt, neu));
    expect(config['children']).toEqual([8341, 8338]);
  });

  it('entfernt ein Kind, das es nicht mehr gibt', () => {
    // Whoever deletes an element in the editor does not want to see it again as "nicht gefunden" (not found) in the dialog.
    // The transfer helper has always discarded what cannot be mapped; having the same behavior here is
    // more important than a second rule — two behaviors of the same helper would be the next
    // source of errors.
    const map = kindMapper(alt, new Map([['sammlung', 8338]]));
    expect(remapElementChildren({ children: [8328, 8330] }, map)['children']).toEqual([8338]);
  });

  it('entfernt eine Kennung, die es nie gab', () => {
    const config = remapElementChildren({ children: [8328, 9999] }, kindMapper(alt, neu));
    expect(config['children']).toEqual([8338]);
  });

  it('fasst auch verschachtelte Formen (tabs, steps)', () => {
    const config = remapElementChildren(
      { tabs: [{ label: 'A', children: [8328] }], steps: [{ children: [8330] }] },
      kindMapper(alt, neu)
    );
    expect((config['tabs'] as Array<{ children: number[] }>)[0]?.children).toEqual([8338]);
    expect((config['steps'] as Array<{ children: number[] }>)[0]?.children).toEqual([8340]);
  });

  it('rührt eine Config ohne Kinder nicht an', () => {
    const roh = { title: 'Nur Text', fields: ['a'] };
    expect(remapElementChildren(roh, kindMapper(alt, neu))).toEqual(roh);
  });

  it('die Route liest die alten Kennungen VOR dem Löschen', () => {
    // The order is the whole fix: after the DELETE there is no bridge any more. Since 2026-12 only
    // removed elements are deleted (kept ones are updated in place) — the order still matters.
    const lesen = ROUTE.indexOf(
      'SELECT id, ref_name, element_type FROM app.application_page_element'
    );
    const loeschen = ROUTE.indexOf('DELETE FROM app.application_page_element WHERE id = ANY');
    expect(lesen).toBeGreaterThan(-1);
    expect(lesen).toBeLessThan(loeschen);
  });

  it('die Route benutzt den Mapper wirklich', () => {
    expect(ROUTE).toMatch(/remapElementChildren\(roh, kindMap\)/);
  });
});
