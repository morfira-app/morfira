import type { NotebookSectionColor } from '@morfira/zod-schemas';
import type { NotebookGraph } from './notebook-api.js';
import type { NotebookFolder } from './notebook-model.js';

/**
 * The network of a page (ADR 0530) — pure. From the surroundings the server delivers and the
 * suggestions of the tabs “Verwandt” (related) and “Erwähnt” (mentioned), **one** picture is made: real links as a line with
 * an arrow, suggestions dashed, missing pages hollow.
 */

export type NetzArt = 'mitte' | 'seite' | 'fehlt' | 'vorschlag';

export interface NetzKnoten {
  /** Unique in the picture; for a suggestion `vorschlag:<identifier>`. */
  id: string;
  title: string;
  art: NetzArt;
  folder: string | null;
  /** The page a click opens — `null` for a missing page. */
  noteId: string | null;
  /** How a suggestion becomes a link: “Siehe auch” (see also) (Verwandt) or in the text (Erwähnt). */
  mode?: 'see_also' | 'mention';
  /** Steps from the center (0, 1, 2). */
  abstand: number;
}

export interface NetzKante {
  from: string;
  to: string;
  art: 'verweis' | 'vorschlag';
}

export interface Netz {
  knoten: NetzKnoten[];
  kanten: NetzKante[];
}

/** More suggestions per kind make the picture restless, without any of them getting better. */
export const VORSCHLAEGE_JE_ART = 5;
export const VORSCHLAG_PREFIX = 'vorschlag:';

type Zeile = Record<string, unknown>;

function abstaende(center: string, kanten: { from: string; to: string }[]): Map<string, number> {
  const nachbarn = new Map<string, string[]>();
  for (const { from, to } of kanten) {
    nachbarn.set(from, [...(nachbarn.get(from) ?? []), to]);
    nachbarn.set(to, [...(nachbarn.get(to) ?? []), from]);
  }
  const ab = new Map([[center, 0]]);
  let rand = [center];
  while (rand.length > 0) {
    const weiter: string[] = [];
    for (const k of rand) {
      for (const n of nachbarn.get(k) ?? []) {
        if (!ab.has(n)) {
          ab.set(n, (ab.get(k) ?? 0) + 1);
          weiter.push(n);
        }
      }
    }
    rand = weiter;
  }
  return ab;
}

export function netzAufbauen(
  graph: NotebookGraph,
  vorschlaege: { related: readonly Zeile[]; mentions: readonly Zeile[] } | null
): Netz {
  const ab = abstaende(graph.center, graph.edges);
  const knoten: NetzKnoten[] = graph.nodes.map((n) => ({
    id: n.id,
    title: n.title,
    art: n.id === graph.center ? 'mitte' : n.missing ? 'fehlt' : 'seite',
    folder: n.folder,
    noteId: n.missing ? null : n.id,
    abstand: ab.get(n.id) ?? 1,
  }));
  const kanten: NetzKante[] = graph.edges.map((e) => ({ ...e, art: 'verweis' }));
  if (!vorschlaege) return { knoten, kanten };

  // What is already in the picture is no longer a suggestion — not on the second level either: there the
  // page is already connected, just not directly; a second dot for it would confuse.
  const schon = new Set(knoten.map((k) => k.noteId).filter(Boolean));
  const quellen: [readonly Zeile[], 'see_also' | 'mention'][] = [
    [vorschlaege.related, 'see_also'],
    [vorschlaege.mentions, 'mention'],
  ];
  for (const [zeilen, mode] of quellen) {
    let genommen = 0;
    for (const z of zeilen) {
      if (genommen >= VORSCHLAEGE_JE_ART) break;
      const id = String(z['id'] ?? '');
      const title = String(z['title'] ?? '');
      if (!id || !title || schon.has(id)) continue;
      schon.add(id);
      genommen++;
      const knotenId = VORSCHLAG_PREFIX + id;
      knoten.push({
        id: knotenId,
        title,
        art: 'vorschlag',
        folder: typeof z['folder'] === 'string' ? z['folder'] : null,
        noteId: id,
        mode,
        abstand: 1,
      });
      kanten.push({ from: graph.center, to: knotenId, art: 'vorschlag' });
    }
  }
  return { knoten, kanten };
}

/**
 * The color of a section — if it has none, that of the nearest section above it that has one. So
 * “Kunden/Meier” carries the green of “Kunden”, without anyone having to color every subsection.
 */
export function abschnittsFarbe(
  folder: string | null,
  folders: readonly NotebookFolder[]
): NotebookSectionColor | null {
  if (!folder) return null;
  const farbe = new Map(folders.map((f) => [f.path, f.color ?? null]));
  const teile = folder.split('/');
  for (let i = teile.length; i > 0; i--) {
    const c = farbe.get(teile.slice(0, i).join('/'));
    if (c) return c;
  }
  return null;
}

/** The outgoing links of the center — existing ones first, then missing ones, each by title. */
export function ausgehend(graph: NotebookGraph): NotebookGraph['nodes'] {
  const ziele = new Set(graph.edges.filter((e) => e.from === graph.center).map((e) => e.to));
  return graph.nodes
    .filter((n) => n.id !== graph.center && ziele.has(n.id))
    .sort((a, b) => Number(a.missing) - Number(b.missing) || a.title.localeCompare(b.title, 'de'));
}

/**
 * How many labels fit on a surface of this width (pixels) without lying on top of each other —
 * roughly one per 30 px, at least eight. Measured in the walkthrough 2026-11-27: in the 220 px
 * wide bar, 23 labeled nodes lay on top of each other.
 */
export function beschriftungsPlatz(breite: number): number {
  return Math.max(8, Math.floor(breite / 30));
}

/**
 * Which nodes carry a label. If all fit, all; otherwise only the center as well as missing pages
 * and suggestions (there are few, and for them in particular you want to know what it is about). The rest
 * show their title on hover, on choosing and in the tooltip.
 */
export function mitBeschriftung(k: NetzKnoten, anzahl: number, platz: number): boolean {
  return anzahl <= platz || k.art !== 'seite';
}
