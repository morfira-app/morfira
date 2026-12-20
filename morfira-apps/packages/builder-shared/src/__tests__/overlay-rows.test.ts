import { describe, expect, it } from 'vitest';
import { splitOverlayRows } from '../overlay-rows.js';

const platz = (elementId: number, y: number, h: number, x = 0, w = 12) => ({
  elementId,
  x,
  y,
  w,
  h,
});
const istDialog = (ids: number[]) => (id: number) => ids.includes(id);

describe('splitOverlayRows (D8)', () => {
  it('streicht die Zeilen eines Dialogs über der Tabelle', () => {
    // Befund D8: Dialog h 4 oben, Tabelle darunter — 4 leere Zeilen ≈ 280 px.
    const { grid, overlays } = splitOverlayRows(
      [platz(1, 0, 2), platz(9, 2, 4), platz(2, 6, 8)],
      istDialog([9])
    );
    expect(overlays.map((o) => o.elementId)).toEqual([9]);
    expect(grid).toEqual([platz(1, 0, 2), platz(2, 2, 8)]);
  });

  it('lässt Zeilen stehen, die ein anderes Element mitbelegt', () => {
    // Dialog to the right of a tall list: the rows belong to the list, nothing moves.
    const { grid } = splitOverlayRows(
      [platz(1, 0, 8, 0, 8), platz(9, 0, 4, 8, 4), platz(2, 8, 2)],
      istDialog([9])
    );
    expect(grid).toEqual([platz(1, 0, 8, 0, 8), platz(2, 8, 2)]);
  });

  it('streicht nur den freien Teil, wenn der Dialog über eine Zeile hinausragt', () => {
    const { grid } = splitOverlayRows(
      [platz(1, 0, 2, 0, 6), platz(9, 0, 5, 6, 6), platz(2, 5, 3)],
      istDialog([9])
    );
    // It shares rows 0–1 with element 1, rows 2–4 belong to it alone.
    expect(grid).toEqual([platz(1, 0, 2, 0, 6), platz(2, 2, 3)]);
  });

  it('gibt ohne Overlay dieselben Plätze zurück', () => {
    const items = [platz(1, 0, 2), platz(2, 2, 4)];
    expect(splitOverlayRows(items, () => false)).toEqual({ grid: items, overlays: [] });
  });

  it('kommt mit mehreren Dialogen und einer Seite nur aus Dialogen zurecht', () => {
    expect(splitOverlayRows([platz(8, 0, 3), platz(9, 3, 4)], istDialog([8, 9]))).toEqual({
      grid: [],
      overlays: [platz(8, 0, 3), platz(9, 3, 4)],
    });
    const { grid } = splitOverlayRows(
      [platz(8, 0, 3), platz(1, 3, 2), platz(9, 5, 4), platz(2, 9, 1)],
      istDialog([8, 9])
    );
    expect(grid).toEqual([platz(1, 0, 2), platz(2, 2, 1)]);
  });
});
