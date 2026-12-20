import { describe, it, expect } from 'vitest';
import { computeWhiteRatio } from '../services/ai/pdf-raster.js';

/** Builds a BGRA bitmap from RGB triples (alpha 255) — pdfium delivers BGRA. */
function bgra(pixels: [number, number, number][]): Uint8Array {
  const out = new Uint8Array(pixels.length * 4);
  pixels.forEach(([r, g, b], i) => {
    out[i * 4] = b;
    out[i * 4 + 1] = g;
    out[i * 4 + 2] = r;
    out[i * 4 + 3] = 255;
  });
  return out;
}

describe('computeWhiteRatio', () => {
  it('returns 1 for an all-white bitmap', () => {
    expect(computeWhiteRatio(bgra([[255, 255, 255], [255, 255, 255]]))).toBe(1);
  });

  it('returns 0 for an all-black bitmap', () => {
    expect(computeWhiteRatio(bgra([[0, 0, 0], [0, 0, 0]]))).toBe(0);
  });

  it('counts the light-pixel fraction (>=245 luminance)', () => {
    // 3 helle (>=245) + 1 dunkles = 0.75
    const ratio = computeWhiteRatio(
      bgra([[255, 255, 255], [255, 255, 255], [250, 250, 250], [10, 10, 10]])
    );
    expect(ratio).toBe(0.75);
  });

  it('treats an empty bitmap as blank', () => {
    expect(computeWhiteRatio(new Uint8Array(0))).toBe(1);
  });
});
