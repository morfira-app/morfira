import { describe, expect, it } from 'vitest';
import { stapelLayout } from '../stapel-layout.js';

/** ADR 0455 (N6, variant A): the phone layout from the desktop layout. */
describe('stapelLayout', () => {
  const desktop = {
    gap: 8,
    gridCols: 12,
    rowHeight: 60,
    version: 3 as const,
    items: [
      { elementId: 4, x: 8, y: 2, w: 4, h: 3, fitContent: true },
      { elementId: 1, x: 0, y: 0, w: 3, h: 1 },
      { elementId: 3, x: 0, y: 2, w: 8, h: 6, fillY: true },
      { elementId: 2, x: 4, y: 0, w: 8, h: 2, minH: 2 },
      { elementId: 5, x: 0, y: 9, w: 12, h: 1 },
    ],
  };

  it('stapelt in Lesereihenfolge (y, dann x), volle Breite, y fortlaufend', () => {
    const mobil = stapelLayout(desktop);
    expect(mobil.items.map((p) => [p.elementId, p.x, p.y, p.w, p.h])).toEqual([
      [1, 0, 0, 12, 1],
      [2, 0, 1, 12, 2],
      [3, 0, 3, 12, 6],
      [4, 0, 9, 12, 3],
      [5, 0, 12, 12, 1],
    ]);
  });

  it('behält h und jedes weitere Feld am Platz und am Layout', () => {
    const mobil = stapelLayout(desktop);
    expect(mobil.items.find((p) => p.elementId === 4)).toMatchObject({ fitContent: true, h: 3 });
    expect(mobil.items.find((p) => p.elementId === 3)).toMatchObject({ fillY: true });
    expect(mobil.items.find((p) => p.elementId === 2)).toMatchObject({ minH: 2 });
    expect(mobil).toMatchObject({ gap: 8, gridCols: 12, rowHeight: 60, version: 3 });
  });

  it('lässt das Desktop-Layout unberührt und nimmt die Spaltenzahl des Rasters', () => {
    const vorher = JSON.stringify(desktop);
    stapelLayout(desktop);
    expect(JSON.stringify(desktop)).toBe(vorher);
    const sechs = stapelLayout({ gridCols: 6, items: [{ x: 2, y: 0, w: 2, h: 1 }] });
    expect(sechs.items).toEqual([{ x: 0, y: 0, w: 6, h: 1 }]);
    expect(stapelLayout({ items: [{ x: 5, y: 3, w: 2, h: 2 }] }).items).toEqual([
      { x: 0, y: 0, w: 12, h: 2 },
    ]);
  });

  it('gleiche Plätze behalten ihre Reihenfolge, ein leeres Layout bleibt leer', () => {
    const gleich = stapelLayout({
      items: [
        { id: 'a', x: 0, y: 0, w: 12, h: 1 },
        { id: 'b', x: 0, y: 0, w: 12, h: 1 },
      ],
    });
    expect(gleich.items.map((p) => p.id)).toEqual(['a', 'b']);
    expect(stapelLayout({ gap: 4, items: [] })).toEqual({ gap: 4, items: [] });
  });
});
