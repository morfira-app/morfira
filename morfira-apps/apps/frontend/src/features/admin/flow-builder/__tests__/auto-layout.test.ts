// @vitest-environment node
import { describe, it, expect } from 'vitest';
import { needsAutoLayout, autoLayout, withReadableLayout } from '../auto-layout.js';
import type { FlowValue } from '../node-adapter.js';

interface Editable {
  type: string;
  name: string;
}

const step = (id: string, x: number, y: number): FlowValue<Editable>['nodes'][number] => ({
  id,
  kind: 'step',
  position: { x, y },
  editable: { type: 'set_variable', name: id },
});
const start = (x: number, y: number): FlowValue<Editable>['nodes'][number] => ({
  id: 'start',
  kind: 'start',
  position: { x, y },
  editable: null,
});

/** True when no two nodes overlap (mirrors `needsAutoLayout`'s box test). */
function noOverlap(value: FlowValue<Editable>): boolean {
  return !needsAutoLayout(value.nodes);
}

describe('needsAutoLayout', () => {
  it('flags agent-style stacked nodes (x equal, 1px apart)', () => {
    const nodes = [start(0, 0), step('n0', 0, 1), step('n1', 0, 2)].map((n) => ({
      position: n.position,
    }));
    expect(needsAutoLayout(nodes)).toBe(true);
  });

  it('accepts well-spaced nodes', () => {
    const nodes = [start(0, 0), step('n0', 0, 110), step('n1', 0, 220)].map((n) => ({
      position: n.position,
    }));
    expect(needsAutoLayout(nodes)).toBe(false);
  });
});

describe('autoLayout', () => {
  it('spreads a stacked linear chain into a non-overlapping top-down column', () => {
    const seed: FlowValue<Editable> = {
      nodes: [start(0, 0), step('n0', 0, 1), step('n1', 0, 2)],
      edges: [
        { id: 'e0', source: 'start', target: 'n0', sourceHandle: 'out' },
        { id: 'e1', source: 'n0', target: 'n1', sourceHandle: 'out' },
      ],
    };
    const out = autoLayout(seed);
    expect(noOverlap(out)).toBe(true);
    // Layered top-down: each successive node sits strictly below its predecessor.
    const y = (id: string) => out.nodes.find((n) => n.id === id)!.position.y;
    expect(y('start')).toBeLessThan(y('n0'));
    expect(y('n0')).toBeLessThan(y('n1'));
  });

  it('places a condition’s two branches side by side on the same layer', () => {
    const seed: FlowValue<Editable> = {
      nodes: [start(0, 0), step('cond', 0, 1), step('yes', 0, 2), step('no', 0, 3)],
      edges: [
        { id: 'e0', source: 'start', target: 'cond', sourceHandle: 'out' },
        { id: 'e1', source: 'cond', target: 'yes', sourceHandle: 'true' },
        { id: 'e2', source: 'cond', target: 'no', sourceHandle: 'false' },
      ],
    };
    const out = autoLayout(seed);
    const node = (id: string) => out.nodes.find((n) => n.id === id)!.position;
    // Both branch children share a y (same depth) and differ in x; `true` (declared first) sits left.
    expect(node('yes').y).toBe(node('no').y);
    expect(node('yes').x).toBeLessThan(node('no').x);
    expect(noOverlap(out)).toBe(true);
  });

  it('preserves node identity, editable payload and edges', () => {
    const seed: FlowValue<Editable> = {
      nodes: [start(0, 0), step('n0', 0, 1)],
      edges: [{ id: 'e0', source: 'start', target: 'n0', sourceHandle: 'out' }],
    };
    const out = autoLayout(seed);
    expect(out.nodes.map((n) => n.id)).toEqual(['start', 'n0']);
    expect(out.nodes[1]!.editable).toEqual({ type: 'set_variable', name: 'n0' });
    expect(out.edges).toEqual(seed.edges);
  });
});

describe('withReadableLayout', () => {
  it('re-lays-out an overlapping graph', () => {
    const seed: FlowValue<Editable> = {
      nodes: [start(0, 0), step('n0', 0, 1)],
      edges: [{ id: 'e0', source: 'start', target: 'n0', sourceHandle: 'out' }],
    };
    expect(noOverlap(withReadableLayout(seed))).toBe(true);
  });

  it('leaves a manually arranged (non-overlapping) graph untouched', () => {
    const seed: FlowValue<Editable> = {
      nodes: [start(40, 10), step('n0', 300, 250)],
      edges: [{ id: 'e0', source: 'start', target: 'n0', sourceHandle: 'out' }],
    };
    expect(withReadableLayout(seed)).toBe(seed);
  });
});
