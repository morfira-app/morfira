import { describe, it, expect } from 'vitest';
import {
  MINDESTENS_H_ELEMENT_TYPES,
  mitKachelHoehe,
  planGridRows,
  waechstMitInhalt,
  type FillLayoutItem,
} from '../layout-fill.js';

/**
 * GUARD for ADR 0495: from appearance generation 2, a tile is **at least**
 * as tall as its grid rows and grows with its content beyond that — on every page, also next to a
 * filling element and on a workspace. The track is `minmax(<px>, max-content)`: never smaller than
 * `h` (where the content fits, nothing changes), never `auto` (the browser would stretch that to the
 * bottom edge on a workspace without an `fr` track).
 */

type Item = FillLayoutItem & { elementId: number };
const typen = new Map<number, string>([
  [1, 'kpi'],
  [2, 'kpi'],
  [3, 'table'],
  [4, 'metric-group'],
  [5, 'text'],
]);
const typVon = (i: Item) => typen.get(i.elementId);

const KACHELN: Item[] = [
  { elementId: 1, x: 0, y: 0, w: 6, h: 2 },
  { elementId: 2, x: 6, y: 0, w: 6, h: 2 },
];

describe('Kachel wächst mit dem Inhalt (B4)', () => {
  it('kpi, metric-group und button (BA32) tragen die Regel', () => {
    expect([...MINDESTENS_H_ELEMENT_TYPES].sort()).toEqual(['button', 'kpi', 'metric-group']);
  });

  it('ein Knopf in einer Rasterzeile: 60 px mindestens, der XL-Knopf (64 px) wächst darüber', () => {
    const items: Item[] = [{ elementId: 9, x: 0, y: 0, w: 6, h: 1 }];
    const plan = planGridRows(mitKachelHoehe({ rowHeight: 60, gap: 8, items }, () => 'button'));
    expect(plan.rowTemplate).toBe('minmax(60px, max-content)');
  });

  it('scrollende Seite ohne Füllen: Endzeile der Kacheln minmax(60px, max-content)', () => {
    const layout = mitKachelHoehe({ rowHeight: 60, gap: 8, items: [...KACHELN] }, typVon);
    expect(layout.items.every((i) => i.mindestensH === true)).toBe(true);
    const plan = planGridRows(layout);
    expect(plan.active).toBe(true);
    expect(plan.rowTemplate).toBe('60px minmax(60px, max-content)');
    expect(plan.fills).toBeUndefined();
  });

  it('neben einem füllenden Element: die Kachelzeile wächst, die Tabelle füllt den Rest', () => {
    const items: Item[] = [...KACHELN, { elementId: 3, x: 0, y: 2, w: 12, h: 4, fillY: true }];
    const plan = planGridRows(mitKachelHoehe({ rowHeight: 60, gap: 8, items }, typVon));
    expect(plan.rowTemplate).toBe(
      '60px minmax(60px, max-content) 60px 60px 60px minmax(60px, 1fr)'
    );
  });

  it('auf einer Arbeitsfläche ohne füllendes Element: max-content, nie auto', () => {
    const plan = planGridRows(
      mitKachelHoehe({ rowHeight: 60, gap: 8, fit: 'viewport', items: [...KACHELN] }, typVon)
    );
    expect(plan.rowTemplate).toBe('60px minmax(60px, max-content)');
    expect(plan.rowTemplate).not.toContain('auto');
  });

  it('die Zelle verliert `contain: size` (sie misst den Inhalt) — auch auf der Arbeitsfläche', () => {
    const [k] = mitKachelHoehe({ items: [...KACHELN] }, typVon).items;
    expect(waechstMitInhalt(k!, 'viewport')).toBe(true);
    expect(waechstMitInhalt(k!, 'scroll')).toBe(true);
  });

  it('ausdrücklich feste Höhe (`fitContent: false`), füllende Kachel und andere Typen bleiben', () => {
    const items: Item[] = [
      { elementId: 1, x: 0, y: 0, w: 6, h: 2, fitContent: false },
      { elementId: 2, x: 6, y: 0, w: 6, h: 2, fillY: true },
      { elementId: 5, x: 0, y: 2, w: 12, h: 1 },
    ];
    const layout = { items };
    expect(mitKachelHoehe(layout, typVon)).toBe(layout);
  });

  it('eine Kachel neben einer Liste nach Inhalt: die Liste (auto) gewinnt die gemeinsame Zeile', () => {
    const items: Item[] = [
      { elementId: 1, x: 0, y: 0, w: 4, h: 2 },
      { elementId: 3, x: 4, y: 0, w: 8, h: 2, fitContent: true },
    ];
    const plan = planGridRows(mitKachelHoehe({ rowHeight: 60, gap: 8, items }, typVon));
    expect(plan.rowTemplate).toBe('60px minmax(60px, auto)');
  });
});
