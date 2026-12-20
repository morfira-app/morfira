/**
 * Pure auto-layout for the node-flow editor. Generated graphs (e.g. the KI-Builder-Agent's
 * `create_action`/`create_workflow` tools, older saved configs, imports) historically carried
 * near-identical node positions, so the step nodes rendered stacked on top of each other. This module
 * detects such overlap (`needsAutoLayout`) and recomputes a readable, layered top-down arrangement
 * from the edges (`autoLayout`: longest-path layering + branch ordering). `withReadableLayout`
 * combines both — it only re-positions when the seed overlaps, so a manually arranged graph is left
 * untouched. Generic over the editor-local step type `E`; unit-tested. The Action- and Workflow-builder
 * shells run it when seeding the editor from a loaded entity.
 */
import type { FlowValue } from './node-adapter.js';

// Canvas-space layout constants. ORIGIN_X matches the lone-start seed (see `node-adapter.configToFlow`).
const ORIGIN_X = 250;
const ORIGIN_Y = 0;
const LAYER_GAP_Y = 110;
const COLUMN_GAP_X = 220;

// A step node is ~150px wide / ~56px tall. Two nodes count as overlapping when both axes are closer
// than these; the editor's own click-to-add stacks 90px apart, which stays just outside the threshold.
const NODE_W = 170;
const NODE_H = 90;

/** True when at least two nodes sit close enough to visually overlap. O(n²) — fine for these sizes. */
export function needsAutoLayout(nodes: Array<{ position: { x: number; y: number } }>): boolean {
  for (let i = 0; i < nodes.length; i++) {
    for (let j = i + 1; j < nodes.length; j++) {
      const a = nodes[i]!.position;
      const b = nodes[j]!.position;
      if (Math.abs(a.x - b.x) < NODE_W && Math.abs(a.y - b.y) < NODE_H) return true;
    }
  }
  return false;
}

/** Recompute readable positions: layered top-down by longest path from the root(s), branches spread. */
export function autoLayout<E>(value: FlowValue<E>): FlowValue<E> {
  const { nodes, edges } = value;
  if (nodes.length <= 1) return value;

  const ids = nodes.map((n) => n.id);
  const children = new Map<string, string[]>();
  const indeg = new Map<string, number>();
  for (const id of ids) {
    children.set(id, []);
    indeg.set(id, 0);
  }
  // Edge declaration order is preserved → a condition's `true` branch sorts left of its `false` branch.
  for (const e of edges) {
    if (!children.has(e.source) || !children.has(e.target)) continue;
    children.get(e.source)!.push(e.target);
    indeg.set(e.target, (indeg.get(e.target) ?? 0) + 1);
  }

  // Roots = nodes without an incoming edge (the start node); fall back to the first node if a cycle
  // leaves none.
  const roots = ids.filter((id) => (indeg.get(id) ?? 0) === 0);
  const seeds = roots.length > 0 ? roots : [ids[0]!];

  // Longest-path layering: relax depth along edges, bounded by node count to stay finite on cycles.
  const depth = new Map<string, number>();
  for (const s of seeds) depth.set(s, 0);
  for (let pass = 0; pass < ids.length; pass++) {
    let changed = false;
    for (const [src, kids] of children) {
      const base = depth.get(src);
      if (base === undefined) continue;
      for (const k of kids) {
        if ((depth.get(k) ?? -1) < base + 1) {
          depth.set(k, base + 1);
          changed = true;
        }
      }
    }
    if (!changed) break;
  }
  // Disconnected nodes (never reached) still get a layer so they don't pile onto layer 0.
  for (const id of ids) if (!depth.has(id)) depth.set(id, 0);

  // Pre-order DFS index → keeps branch subtrees grouped and ordered within their layer.
  const order = new Map<string, number>();
  let counter = 0;
  const visit = (id: string): void => {
    if (order.has(id)) return;
    order.set(id, counter++);
    for (const k of children.get(id) ?? []) visit(k);
  };
  for (const s of seeds) visit(s);
  for (const id of ids) visit(id); // any leftover (disconnected) node, deterministic order

  // Group by layer, order each layer by DFS index, spread horizontally centered on ORIGIN_X.
  const byLayer = new Map<number, string[]>();
  for (const id of ids) {
    const d = depth.get(id) ?? 0;
    const arr = byLayer.get(d);
    if (arr) arr.push(id);
    else byLayer.set(d, [id]);
  }
  const pos = new Map<string, { x: number; y: number }>();
  for (const [d, members] of byLayer) {
    members.sort((a, b) => (order.get(a) ?? 0) - (order.get(b) ?? 0));
    members.forEach((id, i) => {
      pos.set(id, {
        x: ORIGIN_X + (i - (members.length - 1) / 2) * COLUMN_GAP_X,
        y: ORIGIN_Y + d * LAYER_GAP_Y,
      });
    });
  }

  return {
    nodes: nodes.map((n) => ({ ...n, position: pos.get(n.id) ?? n.position })),
    edges,
  };
}

/** Apply `autoLayout` only when the seed's nodes overlap; otherwise return the value untouched. */
export function withReadableLayout<E>(value: FlowValue<E>): FlowValue<E> {
  return needsAutoLayout(value.nodes) ? autoLayout(value) : value;
}
