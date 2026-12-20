// What the `graph` element shows (ADR 0531) — pure: groups and their colors, filters, search and which
// nodes carry a label. The layout lives in `graph.ts`, the drawing in the element.

import type { GraphEdge, PositionedNode } from './graph.js';

export interface AnsichtKnoten {
  id: string;
  label: string;
  /** Group for coloring and filtering — `null`: without group. */
  gruppe: string | null;
  tags: string[];
  /** An open reference: The node does not exist yet, it is drawn hollow. */
  missing: boolean;
}

/**
 * The group from a field value. A path (`Kunden/Meier/2026`) counts down to depth `tiefe`
 * (default 1: “Kunden”) — a note collection has dozens of subsections, but few top-level ones.
 */
export function gruppeVon(wert: unknown, tiefe = 1): string | null {
  if (typeof wert !== 'string' && typeof wert !== 'number') return null;
  const teile = String(wert)
    .split('/')
    .map((t) => t.trim())
    .filter(Boolean);
  if (teile.length === 0) return null;
  return teile.slice(0, Math.max(1, Math.trunc(tiefe) || 1)).join('/');
}

/**
 * Tones for groups, readable light and dark — without a fixed blue (guard `akzent-ohne-blau`, ADR
 * 0475): Blue is the app's accent, a blue group would look like a link. Groups beyond the
 * palette become gray; more than ten colors nobody distinguishes anyway.
 */
export const GRUPPEN_TOENE: readonly string[] = [
  'text-emerald-600 dark:text-emerald-400',
  'text-amber-600 dark:text-amber-300',
  'text-violet-600 dark:text-violet-400',
  'text-pink-600 dark:text-pink-400',
  'text-teal-600 dark:text-teal-300',
  'text-orange-600 dark:text-orange-400',
  'text-red-600 dark:text-red-400',
  'text-sky-600 dark:text-sky-400',
  'text-lime-600 dark:text-lime-400',
  'text-fuchsia-600 dark:text-fuchsia-400',
];
export const OHNE_TON = 'text-gray-400 dark:text-gray-500';

export interface Gruppe {
  /** `''` = without group. */
  name: string;
  anzahl: number;
  ton: string;
}

/** Groups by size (then name), the largest get the colors — stable for the same data. */
export function gruppenMitFarbe(knoten: readonly AnsichtKnoten[]): Gruppe[] {
  const zahl = new Map<string, number>();
  for (const k of knoten) {
    if (k.missing) continue;
    const g = k.gruppe ?? '';
    zahl.set(g, (zahl.get(g) ?? 0) + 1);
  }
  let farbe = 0;
  return [...zahl.entries()]
    .sort((a, b) => b[1] - a[1] || a[0].localeCompare(b[0], 'de'))
    .map(([name, anzahl]) => ({
      name,
      anzahl,
      ton: name === '' ? OHNE_TON : (GRUPPEN_TOENE[farbe++] ?? OHNE_TON),
    }));
}

/** All keywords with count, most frequent first. */
export function schlagworte(knoten: readonly AnsichtKnoten[]): { tag: string; anzahl: number }[] {
  const zahl = new Map<string, number>();
  for (const k of knoten) for (const t of k.tags) zahl.set(t, (zahl.get(t) ?? 0) + 1);
  return [...zahl.entries()]
    .sort((a, b) => b[1] - a[1] || a[0].localeCompare(b[0], 'de'))
    .map(([tag, anzahl]) => ({ tag, anzahl }));
}

/**
 * What remains after the filters: Nodes of hidden groups drop out, with a keyword only nodes
 * that carry it. An open reference stays as long as a visible node points to it — on its own
 * it has neither group nor keyword. Edges only between remaining nodes.
 */
export function filtern(
  knoten: readonly AnsichtKnoten[],
  kanten: readonly GraphEdge[],
  filter: { ausgeblendet: ReadonlySet<string>; tag: string | null }
): { knoten: AnsichtKnoten[]; kanten: GraphEdge[] } {
  const passt = (k: AnsichtKnoten) =>
    !filter.ausgeblendet.has(k.gruppe ?? '') &&
    (filter.tag === null || k.tags.includes(filter.tag));
  const bleibt = new Set(knoten.filter((k) => !k.missing && passt(k)).map((k) => k.id));
  const fehlend = new Set(knoten.filter((k) => k.missing).map((k) => k.id));
  for (const e of kanten) {
    if (bleibt.has(e.from) && fehlend.has(e.to)) bleibt.add(e.to);
  }
  return {
    knoten: knoten.filter((k) => bleibt.has(k.id)),
    kanten: kanten.filter((e) => bleibt.has(e.from) && bleibt.has(e.to)),
  };
}

/** Nodes whose label contains the search text (case-insensitive); empty = no search. */
export function treffer(knoten: readonly AnsichtKnoten[], suche: string): Set<string> {
  const s = suche.trim().toLocaleLowerCase('de');
  if (!s) return new Set();
  return new Set(
    knoten.filter((k) => k.label.toLocaleLowerCase('de').includes(s)).map((k) => k.id)
  );
}

/**
 * How many labels fit on the visible area: roughly one per 40 × 40 pixels at the
 * shown magnification — whoever zooms in sees more names. At least twelve.
 */
export function beschriftungsPlatz(breitePx: number, hoehePx: number, zoom: number): number {
  return Math.max(12, Math.floor(((breitePx * hoehePx) / 1600) * Math.min(4, zoom) * 0.25));
}

/**
 * Which nodes are labeled: all, if they fit; otherwise those with the most connections
 * (they carry the network), plus always those in `immer` (hovered, searched, their neighbors).
 */
export function beschriftete(
  positioned: readonly PositionedNode[],
  grad: ReadonlyMap<string, number>,
  platz: number,
  immer: ReadonlySet<string>
): Set<string> {
  if (positioned.length <= platz) return new Set(positioned.map((p) => p.id));
  const sortiert = [...positioned].sort(
    (a, b) => (grad.get(b.id) ?? 0) - (grad.get(a.id) ?? 0) || a.label.localeCompare(b.label, 'de')
  );
  const out = new Set(sortiert.slice(0, platz).map((p) => p.id));
  for (const id of immer) out.add(id);
  return out;
}

/** Share of nodes with at least one connection, in percent (rounded); open references do not count. */
export function verbundenProzent(alle: number, unverbunden: number): number {
  return alle > 0 ? Math.round((100 * (alle - unverbunden)) / alle) : 0;
}
