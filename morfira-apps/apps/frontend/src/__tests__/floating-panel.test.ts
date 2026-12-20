// @vitest-environment node
import { describe, it, expect } from 'vitest';
import { placeFloating } from '../features/shared/use-floating-panel.js';

/**
 * Floating windows stay in the picture (ADR 0266). Occasion: the icon choice in the properties panel
 * (right edge, 288 px wide) opened a 288 px wide window flush below its button — it
 * stuck out of the screen by the width of the panel margin.
 */
const viewport = { width: 1280, height: 800 };
const panel = { width: 288, height: 340 };

describe('placeFloating', () => {
  it('steht unter dem Knopf, bündig links, wenn dort Platz ist', () => {
    const p = placeFloating({ top: 100, bottom: 136, left: 200 }, panel, viewport);
    expect(p).toMatchObject({ top: 140, left: 200 });
  });

  it('rückt nach links, statt rechts aus dem Bild zu ragen (Icon-Wahl im Eigenschaften-Panel)', () => {
    const p = placeFloating({ top: 100, bottom: 136, left: 1000 }, panel, viewport);
    expect(p.left + panel.width).toBeLessThanOrEqual(viewport.width - 8);
    expect(p.left).toBe(1280 - 8 - 288);
  });

  it('öffnet nach oben, wenn unten kein Platz ist und oben mehr', () => {
    const p = placeFloating({ top: 700, bottom: 736, left: 200 }, panel, viewport);
    expect(p.top).toBe(700 - 4 - 340);
    expect(p.top).toBeGreaterThanOrEqual(8);
  });

  it('begrenzt die Höhe auf den größeren Platz — der Rest rollt', () => {
    const p = placeFloating(
      { top: 380, bottom: 400, left: 200 },
      { width: 288, height: 900 },
      viewport
    );
    // below 800 - 400 - 4 - 8 = 388, above 380 - 4 - 8 = 368 ⇒ below
    expect(p.maxHeight).toBe(388);
    expect(p.top).toBe(404);
  });

  it('hält auf schmalen Bildschirmen den linken Rand und begrenzt die Breite', () => {
    const p = placeFloating({ top: 100, bottom: 136, left: 120 }, panel, {
      width: 280,
      height: 640,
    });
    expect(p.left).toBe(8);
    expect(p.maxWidth).toBe(264);
  });
});
