// Pure, deterministic force-directed layout (Fruchterman-Reingold) for the `graph` element —
// no external package. Start positions lie on a circle (seed-free deterministic), then
// repulsion of all pairs + attraction along the edges + pull to the center with a cooling
// “temperature”. For graph sizes in the two-digit to low three-digit node range
// (note graphs) O(n²·iter) is uncritical.
//
// The pull to the center is not cosmetics: Without it every node without an edge is repelled by all
// others until the boundary clamp holds it. In a note collection that is the majority — measured
// on the instance (2026-10-02) almost all points stuck to the edge, the labels on top of each other.

export interface GraphNode {
  id: string;
  label: string;
}
export interface GraphEdge {
  from: string;
  to: string;
}
export interface PositionedNode extends GraphNode {
  x: number;
  y: number;
}
export interface ViewBox {
  x: number;
  y: number;
  w: number;
  h: number;
}

/**
 * Strength of the pull to the center and factor on the ideal node distance — measured (2026-10-02) on
 * three shapes (30 nodes/3 edges, 5/3, 80/79): With 0.08/1 almost every point in every shape lay
 * at the boundary clamp, with 1/0.6 none, at the same minimum distance relative to the extent.
 * The extent itself is irrelevant — the section is fitted (`fitViewBox`).
 */
const GRAVITY = 1;
const K_FACTOR = 0.6;

/**
 * From this node count Barnes-Hut approximates the repulsion (quadtree, O(n log n) instead of O(n²)). Spike V1
 * (2026-11-27): The exact method needed 1.3 s for 500 nodes in the network,
 * 7.4 s for 1,250 nodes and 29 s for 2,500 nodes — a vault import froze the page.
 * Below that it stays exact: Small graphs look as before, and the approximation would gain nothing.
 */
export const BARNES_HUT_AB = 250;
/** Opening angle: A cell counts as one point if width/distance is below it. */
const THETA = 0.9;

interface Zelle {
  x0: number;
  y0: number;
  size: number;
  /** Number of nodes in the cell and their center of mass. */
  n: number;
  cx: number;
  cy: number;
  /** Leaf: index of the single node; otherwise −1. */
  punkt: number;
  kinder: (Zelle | null)[] | null;
}

function zelle(x0: number, y0: number, size: number): Zelle {
  return { x0, y0, size, n: 0, cx: 0, cy: 0, punkt: -1, kinder: null };
}

function einfuegen(z: Zelle, i: number, pos: { x: number; y: number }[], tiefe = 0): void {
  const p = pos[i]!;
  if (z.n === 0) {
    z.n = 1;
    z.cx = p.x;
    z.cy = p.y;
    z.punkt = i;
    return;
  }
  // Schwerpunkt fortschreiben.
  z.cx = (z.cx * z.n + p.x) / (z.n + 1);
  z.cy = (z.cy * z.n + p.y) / (z.n + 1);
  z.n += 1;
  // Two points at the same spot share the cell — otherwise it would split endlessly.
  if (tiefe > 40) return;
  if (!z.kinder) {
    z.kinder = [null, null, null, null];
    const alt = z.punkt;
    z.punkt = -1;
    if (alt >= 0) unterbringen(z, alt, pos, tiefe);
  }
  unterbringen(z, i, pos, tiefe);
}

function unterbringen(z: Zelle, i: number, pos: { x: number; y: number }[], tiefe: number): void {
  const p = pos[i]!;
  const h = z.size / 2;
  const rechts = p.x >= z.x0 + h ? 1 : 0;
  const unten = p.y >= z.y0 + h ? 1 : 0;
  const k = unten * 2 + rechts;
  const kinder = z.kinder!;
  kinder[k] ??= zelle(z.x0 + rechts * h, z.y0 + unten * h, h);
  einfuegen(kinder[k], i, pos, tiefe + 1);
}

/** Repulsion on node `i` from the tree — the same force as exact, only bundled for distant groups. */
function abstossung(
  z: Zelle,
  i: number,
  pos: { x: number; y: number }[],
  k2: number,
  d: { x: number; y: number }
): void {
  if (z.n === 0 || z.punkt === i) return;
  const p = pos[i]!;
  const dx = p.x - z.cx;
  const dy = p.y - z.cy;
  const dist = Math.hypot(dx, dy) || 0.01;
  if (!z.kinder || z.size / dist < THETA) {
    const force = (z.n * k2) / dist / dist;
    d.x += dx * force;
    d.y += dy * force;
    return;
  }
  for (const kind of z.kinder) if (kind) abstossung(kind, i, pos, k2, d);
}

export function layoutGraph(
  nodes: GraphNode[],
  edges: GraphEdge[],
  opts: { width: number; height: number; iterations?: number }
): PositionedNode[] {
  const n = nodes.length;
  if (n === 0) return [];
  const { width, height } = opts;
  const iterations = opts.iterations ?? 200;
  const k = K_FACTOR * Math.sqrt((width * height) / n); // idealer Knotenabstand
  const cx = width / 2;
  const cy = height / 2;
  const radius = Math.min(width, height) / 2.5;

  const pos: PositionedNode[] = nodes.map((node, i) => ({
    ...node,
    x: cx + radius * Math.cos((2 * Math.PI * i) / n),
    y: cy + radius * Math.sin((2 * Math.PI * i) / n),
  }));
  const idx = new Map(pos.map((p, i) => [p.id, i]));

  let temp = width / 10;
  const cool = temp / (iterations + 1);

  for (let it = 0; it < iterations; it++) {
    const disp = pos.map(() => ({ x: 0, y: 0 }));

    if (n >= BARNES_HUT_AB) {
      // Repulsion approximated: one quadtree per pass.
      let minX = Infinity;
      let minY = Infinity;
      let maxX = -Infinity;
      let maxY = -Infinity;
      for (const p of pos) {
        minX = Math.min(minX, p.x);
        minY = Math.min(minY, p.y);
        maxX = Math.max(maxX, p.x);
        maxY = Math.max(maxY, p.y);
      }
      const wurzel = zelle(minX, minY, Math.max(maxX - minX, maxY - minY, 1) + 1);
      for (let i = 0; i < n; i++) einfuegen(wurzel, i, pos);
      for (let i = 0; i < n; i++) abstossung(wurzel, i, pos, k * k, disp[i]!);
    }

    // Repulsion: all pairs (exact, below BARNES_HUT_AB).
    for (let i = 0; n < BARNES_HUT_AB && i < n; i++) {
      const pi = pos[i]!;
      const di = disp[i]!;
      for (let j = i + 1; j < n; j++) {
        const pj = pos[j]!;
        const dj = disp[j]!;
        const dx = pi.x - pj.x;
        const dy = pi.y - pj.y;
        const dist = Math.hypot(dx, dy) || 0.01;
        const force = (k * k) / dist / dist; // (k²/dist) as unit vector·(k²/dist)
        di.x += dx * force;
        di.y += dy * force;
        dj.x -= dx * force;
        dj.y -= dy * force;
      }
    }

    // Attraction: along the edges.
    for (const e of edges) {
      const a = idx.get(e.from);
      const b = idx.get(e.to);
      if (a === undefined || b === undefined || a === b) continue;
      const pa = pos[a]!;
      const pb = pos[b]!;
      const dx = pa.x - pb.x;
      const dy = pa.y - pb.y;
      const dist = Math.hypot(dx, dy) || 0.01;
      const force = dist / k; // (dist²/k) as unit vector·(dist²/k) = (dx,dy)·(dist/k)
      disp[a]!.x -= dx * force;
      disp[a]!.y -= dy * force;
      disp[b]!.x += dx * force;
      disp[b]!.y += dy * force;
    }

    // Pull to the center: grows with distance, keeps unconnected parts together.
    for (let i = 0; i < n; i++) {
      const p = pos[i]!;
      const d = disp[i]!;
      const dx = p.x - cx;
      const dy = p.y - cy;
      const dist = Math.hypot(dx, dy) || 0.01;
      const force = (GRAVITY * dist) / k;
      d.x -= dx * force;
      d.y -= dy * force;
    }

    // Apply with temperature cap + clamp into the area (safety net, not design).
    for (let i = 0; i < n; i++) {
      const p = pos[i]!;
      const d = disp[i]!;
      const len = Math.hypot(d.x, d.y) || 0.01;
      p.x += (d.x / len) * Math.min(len, temp);
      p.y += (d.y / len) * Math.min(len, temp);
      p.x = Math.max(24, Math.min(width - 24, p.x));
      p.y = Math.max(24, Math.min(height - 24, p.y));
    }
    temp = Math.max(cool, temp - cool);
  }

  return pos;
}

/** Separates nodes with at least one (resolvable) edge from those without — pure. */
export function splitIsolated(
  nodes: GraphNode[],
  edges: GraphEdge[]
): { connected: GraphNode[]; isolated: GraphNode[] } {
  const ids = new Set(nodes.map((n) => n.id));
  const linked = new Set<string>();
  for (const e of edges) {
    if (e.from === e.to || !ids.has(e.from) || !ids.has(e.to)) continue;
    linked.add(e.from);
    linked.add(e.to);
  }
  return {
    connected: nodes.filter((n) => linked.has(n.id)),
    isolated: nodes.filter((n) => !linked.has(n.id)),
  };
}

/** Number of edges per node (self-references and edges into nothing do not count). */
export function degrees(nodes: GraphNode[], edges: GraphEdge[]): Map<string, number> {
  const out = new Map(nodes.map((n) => [n.id, 0]));
  for (const e of edges) {
    if (e.from === e.to || !out.has(e.from) || !out.has(e.to)) continue;
    out.set(e.from, (out.get(e.from) ?? 0) + 1);
    out.set(e.to, (out.get(e.to) ?? 0) + 1);
  }
  return out;
}

/**
 * Section that shows all nodes including labels (“Einpassen”, fit). Labels stand to the right
 * of the point, so more margin on the right. The aspect ratio of the drawing area is preserved.
 */
export function fitViewBox(
  positioned: PositionedNode[],
  opts: { aspect: number; labelWidth: number; margin: number }
): ViewBox {
  if (positioned.length === 0) return { x: 0, y: 0, w: 100, h: 100 / opts.aspect };
  const xs = positioned.map((p) => p.x);
  const ys = positioned.map((p) => p.y);
  let x = Math.min(...xs) - opts.margin;
  let y = Math.min(...ys) - opts.margin;
  let w = Math.max(...xs) + opts.labelWidth + opts.margin - x;
  let h = Math.max(...ys) + opts.margin - y;
  // Widen to the aspect ratio, centered.
  if (w / h > opts.aspect) {
    const nh = w / opts.aspect;
    y -= (nh - h) / 2;
    h = nh;
  } else {
    const nw = h * opts.aspect;
    x -= (nw - w) / 2;
    w = nw;
  }
  return { x, y, w, h };
}

/** Zooms around a point (in drawing coordinates): `factor` < 1 magnifies, > 1 shrinks. */
export function zoomViewBox(view: ViewBox, factor: number, at: { x: number; y: number }): ViewBox {
  const w = view.w * factor;
  const h = view.h * factor;
  return {
    x: at.x - (at.x - view.x) * factor,
    y: at.y - (at.y - view.y) * factor,
    w,
    h,
  };
}

/** Edges with resolved endpoint positions (discards edges to unknown nodes). */
export function edgeLines(
  positioned: PositionedNode[],
  edges: GraphEdge[]
): Array<{ from: string; to: string; x1: number; y1: number; x2: number; y2: number }> {
  const byId = new Map(positioned.map((p) => [p.id, p]));
  const out: Array<{ from: string; to: string; x1: number; y1: number; x2: number; y2: number }> =
    [];
  for (const e of edges) {
    const a = byId.get(e.from);
    const b = byId.get(e.to);
    if (a && b && a !== b) out.push({ from: a.id, to: b.id, x1: a.x, y1: a.y, x2: b.x, y2: b.y });
  }
  return out;
}
