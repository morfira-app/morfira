// @vitest-environment node
import { describe, it, expect } from 'vitest';
import {
  flattenTree,
  descendantIds,
  getProjection,
  buildReorder,
} from '../features/page-editor/page-tree.js';

interface P {
  id: number;
  parent_id: number | null;
  sort_order: number;
}
const p = (id: number, parent_id: number | null, sort_order: number): P => ({
  id,
  parent_id,
  sort_order,
});

describe('page-tree', () => {
  it('flattens a flat parent_id list into DFS order with depth', () => {
    // 1 (a), 2 child of 1 (b), 3 (c); given out of order by sort_order
    const pages = [p(3, null, 2), p(1, null, 0), p(2, 1, 1)];
    const flat = flattenTree(pages);
    expect(flat.map((f) => f.id)).toEqual([1, 2, 3]);
    expect(flat.map((f) => f.depth)).toEqual([0, 1, 0]);
  });

  it('surfaces orphans and cycles at the top level instead of dropping them', () => {
    const orphan = flattenTree([p(1, null, 0), p(2, 99, 1)]); // parent 99 missing
    expect(orphan.find((f) => f.id === 2)?.depth).toBe(0);
    const cycle = flattenTree([p(1, 2, 0), p(2, 1, 1)]); // 1↔2 cycle
    expect(cycle.map((f) => f.id).sort()).toEqual([1, 2]);
  });

  it('collects descendant ids transitively', () => {
    const pages = [p(1, null, 0), p(2, 1, 1), p(3, 2, 2), p(4, null, 3)];
    expect([...descendantIds(pages, 1)].sort()).toEqual([2, 3]);
    expect([...descendantIds(pages, 4)]).toEqual([]);
  });

  it('projects a drag to the right as nesting under the previous item', () => {
    const pages = [p(1, null, 0), p(2, null, 1)];
    const flat = flattenTree(pages);
    // drag item 2 over itself with a positive offset → becomes child of item 1
    const proj = getProjection(flat, 2, 2, 30, 16, 2);
    expect(proj).toEqual({ depth: 1, parentId: 1 });
    // zero offset → stays top-level
    expect(getProjection(flat, 2, 2, 0, 16, 2)).toEqual({ depth: 0, parentId: null });
  });

  it('caps nesting at maxDepth', () => {
    const pages = [p(1, null, 0), p(2, 1, 1)];
    const flat = flattenTree(pages); // depths [0,1]
    // dragging a 3rd item under item 2 with a big offset, maxDepth 1 → capped at depth 1
    const proj = getProjection(
      [...flat, { id: 3, parent_id: null, sort_order: 2, depth: 0 }],
      3,
      3,
      200,
      16,
      1
    );
    expect(proj.depth).toBeLessThanOrEqual(1);
  });

  it('rebuilds the reorder payload, moving a subtree and re-parenting the active item', () => {
    const pages = [p(1, null, 0), p(2, 1, 1), p(3, null, 2)];
    // move page 1 (with child 2) to be a child of page 3
    const order = buildReorder(pages, 1, 3, 3);
    const byId = Object.fromEntries(order.map((o) => [o.id, o]));
    expect(byId[1]!.parent_id).toBe(3); // re-parented
    expect(byId[2]!.parent_id).toBe(1); // child stays under 1
    // sort_order is a contiguous 0..n-1 sequence
    expect(order.map((o) => o.sort_order).sort((a, b) => a - b)).toEqual([0, 1, 2]);
  });
});
