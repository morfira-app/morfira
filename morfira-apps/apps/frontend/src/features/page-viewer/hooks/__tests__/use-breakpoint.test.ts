// @vitest-environment node
import { describe, expect, it } from 'vitest';
import { getBreakpoint } from '../use-breakpoint.js';

describe('getBreakpoint', () => {
  it('teilt Fenster ohne Touch wie bisher nach der Breite ein', () => {
    expect(getBreakpoint(375, false)).toBe('mobile');
    expect(getBreakpoint(800, false)).toBe('tablet');
    expect(getBreakpoint(1023, false)).toBe('tablet');
    expect(getBreakpoint(1024, false)).toBe('default');
    expect(getBreakpoint(1280, false)).toBe('default');
  });

  it('gibt einem Tablet im Querformat das Tablet-Layout (D35)', () => {
    // iPad 10th gen/Air (1180), iPad Pro 11" (1194), iPad Pro 12.9" (1366) in landscape.
    for (const breite of [1180, 1194, 1366]) expect(getBreakpoint(breite, true)).toBe('tablet');
  });

  it('lässt große Touch-Bildschirme beim Desktop-Layout', () => {
    expect(getBreakpoint(1440, true)).toBe('default');
    expect(getBreakpoint(1920, true)).toBe('default');
  });

  it('bleibt beim Telefon, auch mit Touch', () => {
    expect(getBreakpoint(390, true)).toBe('mobile');
  });
});
