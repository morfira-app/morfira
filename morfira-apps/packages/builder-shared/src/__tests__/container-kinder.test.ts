import { describe, it, expect } from 'vitest';
import { containerKinder, kindKennungen } from '../container-kinder.js';
import { splitOverlayRows } from '../overlay-rows.js';

describe('Kinder eines Containers', () => {
  it('liest alle drei Formen: children, tabs[].children, steps[].children', () => {
    expect(kindKennungen({ children: [1, 2] })).toEqual([1, 2]);
    expect(
      kindKennungen({
        tabs: [
          { label: 'Liste', children: [3] },
          { label: 'Neu', children: [4, 5] },
        ],
      })
    ).toEqual([3, 4, 5]);
    expect(kindKennungen({ steps: [{ title: 'Eins', children: [6] }] })).toEqual([6]);
  });

  it('übergeht alles, was keine Kennung ist', () => {
    expect(kindKennungen(null)).toEqual([]);
    expect(kindKennungen({ children: [{ ref: 'x' }, 7] })).toEqual([7]);
    expect(kindKennungen({ tabs: [null, { label: 'leer' }] })).toEqual([]);
  });

  it('sammelt die Kinder einer ganzen Seite', () => {
    const kinder = containerKinder([
      { config: { tabs: [{ label: 'A', children: [10] }] } },
      { config: { children: [11] } },
      { config: {} },
    ]);
    expect([...kinder].sort()).toEqual([10, 11]);
  });

  it('nimmt Reiter-Kinder samt ihrer Zeilen aus dem Raster (Seite „Bücher")', () => {
    // Header (row 0–1), tab (2–7), below it, by mistake, the tab's fields (8–13).
    const items = [
      { elementId: 1, y: 0, h: 2 },
      { elementId: 2, y: 2, h: 6 },
      { elementId: 3, y: 8, h: 4 },
      { elementId: 4, y: 12, h: 2 },
    ];
    const kinder = containerKinder([{ config: { tabs: [{ label: 'Neu', children: [3, 4] }] } }]);
    const { grid } = splitOverlayRows(items, (id) => kinder.has(id));
    expect(grid.map((i) => i.elementId)).toEqual([1, 2]);
  });
});
