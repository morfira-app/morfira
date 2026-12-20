// @vitest-environment node
import { describe, it, expect } from 'vitest';
import type { LayoutItem } from '@morfira/types';
import {
  hasCollision,
  clampItem,
  resolveLayoutChange,
  computeAlignmentGuides,
} from '../layout-geometry.js';

const item = (elementId: number, x: number, y: number, w: number, h: number): LayoutItem => ({
  elementId,
  x,
  y,
  w,
  h,
});

describe('hasCollision', () => {
  const items = [item(1, 0, 0, 3, 2), item(2, 4, 0, 2, 2)];

  it('detects overlap', () => {
    expect(hasCollision(items, item(99, 2, 0, 3, 2), 99)).toBe(true);
  });

  it('ignores the excluded element', () => {
    expect(hasCollision(items, item(1, 0, 0, 3, 2), 1)).toBe(false);
  });

  it('allows adjacent placement', () => {
    expect(hasCollision(items, item(99, 3, 0, 1, 2), 99)).toBe(false);
  });
});

describe('clampItem', () => {
  it('keeps the item inside the right grid edge', () => {
    expect(clampItem(item(1, 10, 0, 6, 2), 12)).toMatchObject({ x: 10, w: 2 });
  });

  it('enforces a minimum size of 1×1', () => {
    expect(clampItem(item(1, 0, 0, 0, 0), 12)).toMatchObject({ w: 1, h: 1 });
  });

  it('clamps negative positions to zero', () => {
    expect(clampItem(item(1, -3, -2, 2, 2), 12)).toMatchObject({ x: 0, y: 0 });
  });

  it('honours per-element minW/minH', () => {
    expect(clampItem({ ...item(1, 0, 0, 1, 1), minW: 3, minH: 2 }, 12)).toMatchObject({
      w: 3,
      h: 2,
    });
  });

  it('honours per-element maxW/maxH', () => {
    expect(clampItem({ ...item(1, 0, 0, 10, 10), maxW: 4, maxH: 3 }, 12)).toMatchObject({
      w: 4,
      h: 3,
    });
  });
});

describe('resolveLayoutChange', () => {
  const items = [item(1, 0, 0, 3, 2), item(2, 6, 0, 2, 2)];

  it('returns the clamped patch when free', () => {
    expect(resolveLayoutChange(items, items[0]!, { x: 0, y: 4, w: 3, h: 2 }, 12)).toEqual({
      x: 0,
      y: 4,
      w: 3,
      h: 2,
    });
  });

  it('rejects a colliding change', () => {
    expect(resolveLayoutChange(items, items[0]!, { x: 5, y: 0, w: 3, h: 2 }, 12)).toBeNull();
  });

  it('clamps an oversized resize before the collision test', () => {
    expect(resolveLayoutChange(items, items[1]!, { x: 6, y: 0, w: 99, h: 2 }, 12)).toEqual({
      x: 6,
      y: 0,
      w: 6,
      h: 2,
    });
  });

  it('applies the item own maxW during a resize', () => {
    const constrained: LayoutItem = { ...item(2, 6, 0, 2, 2), maxW: 3 };
    expect(resolveLayoutChange([items[0]!, constrained], constrained, { x: 6, y: 0, w: 6, h: 2 }, 12)).toEqual({
      x: 6,
      y: 0,
      w: 3,
      h: 2,
    });
  });
});

describe('computeAlignmentGuides', () => {
  const items = [item(1, 0, 0, 3, 2), item(2, 3, 0, 2, 4)];

  it('reports a vertical guide where edges line up', () => {
    // active right edge (x+w = 3) matches item 2 left edge
    const g = computeAlignmentGuides(items, { x: 0, y: 0, w: 3, h: 2 }, 1);
    expect(g.vertical).toContain(3);
  });

  it('reports a horizontal guide for matching tops', () => {
    const g = computeAlignmentGuides(items, { x: 6, y: 0, w: 2, h: 2 }, 99);
    expect(g.horizontal).toContain(0);
  });

  it('ignores the excluded item', () => {
    const g = computeAlignmentGuides(items, { x: 0, y: 0, w: 3, h: 2 }, 1);
    // only item 2 remains; no self-alignment counted
    expect(g.vertical).toEqual([3]);
  });
});
