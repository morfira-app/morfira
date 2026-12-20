// @vitest-environment node
import { describe, it, expect } from 'vitest';
import {
  layoutGraph,
  edgeLines,
  splitIsolated,
  degrees,
  fitViewBox,
  zoomViewBox,
  type GraphNode,
  type GraphEdge,
} from '../graph.js';

const box = { width: 800, height: 520 };

describe('layoutGraph', () => {
  it('returns one finite, in-bounds position per node', () => {
    const nodes: GraphNode[] = [
      { id: 'a', label: 'A' },
      { id: 'b', label: 'B' },
      { id: 'c', label: 'C' },
    ];
    const edges: GraphEdge[] = [
      { from: 'a', to: 'b' },
      { from: 'b', to: 'c' },
    ];
    const pos = layoutGraph(nodes, edges, box);
    expect(pos).toHaveLength(3);
    for (const p of pos) {
      expect(Number.isFinite(p.x)).toBe(true);
      expect(Number.isFinite(p.y)).toBe(true);
      expect(p.x).toBeGreaterThanOrEqual(24);
      expect(p.x).toBeLessThanOrEqual(box.width - 24);
      expect(p.y).toBeGreaterThanOrEqual(24);
      expect(p.y).toBeLessThanOrEqual(box.height - 24);
    }
    expect(pos.map((p) => p.id)).toEqual(['a', 'b', 'c']);
  });

  it('is deterministic (same input → same output)', () => {
    const nodes: GraphNode[] = [
      { id: 'a', label: 'A' },
      { id: 'b', label: 'B' },
    ];
    const edges: GraphEdge[] = [{ from: 'a', to: 'b' }];
    expect(layoutGraph(nodes, edges, box)).toEqual(layoutGraph(nodes, edges, box));
  });

  it('handles an empty graph', () => {
    expect(layoutGraph([], [], box)).toEqual([]);
  });
});

describe('edgeLines', () => {
  it('resolves endpoint coordinates and drops edges to unknown nodes', () => {
    const pos = layoutGraph(
      [
        { id: 'a', label: 'A' },
        { id: 'b', label: 'B' },
      ],
      [],
      box
    );
    const lines = edgeLines(pos, [
      { from: 'a', to: 'b' },
      { from: 'a', to: 'ghost' }, // dropped
    ]);
    expect(lines).toHaveLength(1);
    const a = pos.find((p) => p.id === 'a')!;
    const b = pos.find((p) => p.id === 'b')!;
    expect(lines[0]).toEqual({ from: 'a', to: 'b', x1: a.x, y1: a.y, x2: b.x, y2: b.y });
  });
});

describe('Wissensnetz-Bestand (viele Notizen, wenige Verweise)', () => {
  // Shape of the instance on 2026-10-02: 31 notes, a handful of references. Without a pull to the center
  // almost every point stuck to the boundary clamp.
  const nodes: GraphNode[] = Array.from({ length: 30 }, (_, i) => ({
    id: `n${i}`,
    label: `N${i}`,
  }));
  const edges: GraphEdge[] = [
    { from: 'n0', to: 'n1' },
    { from: 'n1', to: 'n2' },
    { from: 'n3', to: 'n4' },
  ];

  it('drückt die Punkte nicht an den Rand', () => {
    const pos = layoutGraph(nodes, edges, box);
    const amRand = pos.filter(
      (p) => p.x <= 25 || p.x >= box.width - 25 || p.y <= 25 || p.y >= box.height - 25
    );
    expect(amRand.length).toBeLessThanOrEqual(3);
  });

  it('trennt unverbundene Knoten ab — Kanten ins Leere und Selbstbezüge zählen nicht', () => {
    const { connected, isolated } = splitIsolated(nodes, [
      ...edges,
      { from: 'n5', to: 'ghost' },
      { from: 'n6', to: 'n6' },
    ]);
    expect(connected.map((n) => n.id)).toEqual(['n0', 'n1', 'n2', 'n3', 'n4']);
    expect(isolated).toHaveLength(25);
  });

  it('zählt Verbindungen je Knoten', () => {
    const d = degrees(nodes, edges);
    expect(d.get('n1')).toBe(2);
    expect(d.get('n0')).toBe(1);
    expect(d.get('n9')).toBe(0);
  });
});

describe('Ausschnitt', () => {
  it('passt alle Punkte samt Beschriftung ein und hält das Seitenverhältnis', () => {
    const pos = [
      { id: 'a', label: 'A', x: 100, y: 100 },
      { id: 'b', label: 'B', x: 300, y: 150 },
    ];
    const v = fitViewBox(pos, { aspect: 2, labelWidth: 50, margin: 10 });
    expect(v.w / v.h).toBeCloseTo(2);
    expect(v.x).toBeLessThanOrEqual(90);
    expect(v.x + v.w).toBeGreaterThanOrEqual(360);
    expect(v.y).toBeLessThanOrEqual(90);
    expect(v.y + v.h).toBeGreaterThanOrEqual(160);
  });

  it('zoomt um den Zeiger: der Punkt unter dem Zeiger bleibt stehen', () => {
    const v = { x: 0, y: 0, w: 100, h: 50 };
    const z = zoomViewBox(v, 0.5, { x: 80, y: 40 });
    expect(z.w).toBe(50);
    expect((80 - z.x) / z.w).toBeCloseTo((80 - v.x) / v.w);
    expect((40 - z.y) / z.h).toBeCloseTo((40 - v.y) / v.h);
  });
});
