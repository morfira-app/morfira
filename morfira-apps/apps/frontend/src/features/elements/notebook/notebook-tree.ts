/**
 * Order in depth (ADR 0524) — pure, so that the rules are testable.
 *
 * Subpages stay indentation (ADR 0382), sections stay folder paths (Core ADR-067); what is new is
 * the **block**: a page forms with all directly following, more deeply indented pages a
 * unit that moves, indents, collapses and goes to the trash together. Dropping follows
 * the same rule everywhere: upper third before, middle into, lower third after.
 */
import { NOTEBOOK_MAX_INDENT } from '@morfira/zod-schemas';
import type { NotebookEntry, Section } from './notebook-model.js';

export type Wo = 'before' | 'inside' | 'after';
export type Ordnung = { id: string; indent: number }[];

const ebene = (p: { indent?: number }) => p.indent ?? 0;

/** Where a drop on a row leads — top before, middle into, bottom after. */
export function dropZone(offsetY: number, height: number): Wo {
  if (height <= 0) return 'inside';
  const anteil = offsetY / height;
  if (anteil < 1 / 3) return 'before';
  if (anteil > 2 / 3) return 'after';
  return 'inside';
}

/** The block of a page: itself and all directly following, more deeply indented pages. */
export function blockOf(pages: readonly NotebookEntry[], id: string): NotebookEntry[] {
  const start = pages.findIndex((p) => p.id === id);
  if (start < 0) return [];
  const kopf = ebene(pages[start]!);
  let ende = start + 1;
  while (ende < pages.length && ebene(pages[ende]!) > kopf) ende++;
  return pages.slice(start, ende);
}

/** Does the page at `index` have subpages? */
export function hasSubpages(pages: readonly NotebookEntry[], index: number): boolean {
  const p = pages[index];
  const naechste = pages[index + 1];
  return p !== undefined && naechste !== undefined && ebene(naechste) > ebene(p);
}

/** The visible pages when those named in `collapsed` are collapsed. */
export function visiblePages(
  pages: readonly NotebookEntry[],
  collapsed: ReadonlySet<string>
): NotebookEntry[] {
  const out: NotebookEntry[] = [];
  let verdecktUnter: number | null = null;
  for (const p of pages) {
    if (verdecktUnter !== null && ebene(p) > verdecktUnter) continue;
    verdecktUnter = collapsed.has(p.id) ? ebene(p) : null;
    out.push(p);
  }
  return out;
}

const alsOrdnung = (pages: readonly NotebookEntry[]): Ordnung =>
  pages.map((p, i) => ({ id: p.id, indent: i === 0 ? 0 : ebene(p) }));

/** The order as it is right now — the way back of a move (E1, ADR 0529). */
export const ordnungVon = alsOrdnung;

/**
 * A block lands in a page list: before, in or after the target page; `null` = to the end.
 *
 * The head takes on the level of the target (into: one deeper, as the first subpage; after: after
 * the whole block of the target), its subpages keep their distance from it. `list` may
 * contain the block (reordering in the same section) or not (from another one). `null` if it
 * does not work: target in its own block, unknown target, deeper than allowed.
 */
export function placeBlock(
  list: readonly NotebookEntry[],
  block: readonly NotebookEntry[],
  ziel: { id: string; wo: Wo } | null
): Ordnung | null {
  const kopf = block[0];
  if (!kopf) return null;
  const imBlock = new Set(block.map((b) => b.id));
  const rest = list.filter((p) => !imBlock.has(p.id));
  let index = rest.length;
  let kopfEbene = 0;
  if (ziel) {
    if (imBlock.has(ziel.id)) return null;
    const t = rest.findIndex((p) => p.id === ziel.id);
    if (t < 0) return null;
    const zielEbene = ebene(rest[t]!);
    if (ziel.wo === 'before') {
      index = t;
      kopfEbene = zielEbene;
    } else if (ziel.wo === 'inside') {
      index = t + 1;
      kopfEbene = zielEbene + 1;
    } else {
      index = t + blockOf(rest, ziel.id).length;
      kopfEbene = zielEbene;
    }
  }
  if (index === 0) kopfEbene = 0;
  const versatz = kopfEbene - ebene(kopf);
  const neu = block.map((b) => ({ ...b, indent: ebene(b) + versatz }));
  if (neu.some((b) => b.indent < 0 || b.indent > NOTEBOOK_MAX_INDENT)) return null;
  return alsOrdnung([...rest.slice(0, index), ...neu, ...rest.slice(index)]);
}

/**
 * Indent or outdent a page with its subpages (Tab, Shift+Tab, “⋯”): at most one level
 * below the page before, no subpage deeper than allowed, the first page never. `null` = does not work.
 */
export function indentBlock(
  pages: readonly NotebookEntry[],
  id: string,
  delta: 1 | -1
): Ordnung | null {
  const i = pages.findIndex((p) => p.id === id);
  if (i <= 0) return null;
  const block = blockOf(pages, id);
  const kopf = ebene(pages[i]!) + delta;
  if (kopf < 0 || kopf > ebene(pages[i - 1]!) + 1) return null;
  if (block.some((b) => ebene(b) + delta > NOTEBOOK_MAX_INDENT)) return null;
  const imBlock = new Set(block.map((b) => b.id));
  return pages.map((p, j) => ({
    id: p.id,
    indent: j === 0 ? 0 : ebene(p) + (imBlock.has(p.id) ? delta : 0),
  }));
}

/** The order when only the page goes: its subpages move up one level. */
export function withoutPage(pages: readonly NotebookEntry[], id: string): Ordnung {
  const kinder = new Set(
    blockOf(pages, id)
      .slice(1)
      .map((b) => b.id)
  );
  return pages
    .filter((p) => p.id !== id)
    .map((p, i) => ({
      id: p.id,
      indent: i === 0 ? 0 : Math.max(0, ebene(p) - (kinder.has(p.id) ? 1 : 0)),
    }));
}

/** Two orders equal? Then there is nothing to save. */
export function sameOrder(a: Ordnung, pages: readonly NotebookEntry[]): boolean {
  const b = alsOrdnung(pages);
  return a.length === b.length && a.every((x, i) => x.id === b[i]!.id && x.indent === b[i]!.indent);
}

// ── Sections ────────────────────────────────────────────────────────────────────────────────

/** The parent path of a section; `''` = top level. */
export const parentPath = (path: string): string =>
  path.includes('/') ? path.slice(0, path.lastIndexOf('/')) : '';

const liegtUnter = (path: string, oben: string) => path.startsWith(`${oben}/`);

/** Does the section have subsections? */
export function hasSubsections(sections: readonly Section[], path: string): boolean {
  return sections.some((s) => liegtUnter(s.path, path));
}

/** The visible sections when those named in `collapsed` are collapsed. */
export function visibleSections(
  sections: readonly Section[],
  collapsed: ReadonlySet<string>
): Section[] {
  const zu = [...collapsed];
  return sections.filter((s) => !zu.some((c) => liegtUnter(s.path, c)));
}

/** The sections above a path, from outside in — they open when it is chosen. */
export function ancestorPaths(path: string | null): string[] {
  if (!path) return [];
  const teile = path.split('/');
  return teile.slice(0, -1).map((_, i) => teile.slice(0, i + 1).join('/'));
}

/**
 * A section dragged onto another: line up before or after it under its parent, or
 * into it. `to` is the new path (equal to `from` if it only changes the order), `order`
 * the order of its new siblings. `null` if it does not work: into itself, or the name
 * already exists there — Core would silently merge the two.
 */
export function sectionDrop(
  sections: readonly Section[],
  from: string,
  onto: string,
  wo: Wo
): { to: string; order: string[] } | null {
  if (from === onto || liegtUnter(onto, from)) return null;
  const eltern = wo === 'inside' ? onto : parentPath(onto);
  const name = from.slice(from.lastIndexOf('/') + 1);
  const to = eltern ? `${eltern}/${name}` : name;
  if (to !== from && sections.some((s) => s.path === to)) return null;
  const geschwister = sections
    .filter((s) => parentPath(s.path) === eltern && s.path !== from)
    .map((s) => s.path);
  if (wo === 'inside') return { to, order: [...geschwister, to] };
  const i = geschwister.indexOf(onto);
  geschwister.splice(wo === 'before' ? i : i + 1, 0, to);
  return { to, order: geschwister };
}

// ── Dragging ────────────────────────────────────────────────────────────────────────────────

/** What is being dragged right now. */
export interface Gezogen {
  art: 'page' | 'section';
  id: string;
}

/** Where it would land: on a page, a section (`''` = top level) or at the end of the list. */
export interface Ablage {
  art: 'page' | 'section' | 'end';
  id: string;
  wo: Wo;
}

export const gleicheAblage = (a: Ablage | null, b: Ablage | null): boolean =>
  a === b || (a !== null && b !== null && a.art === b.art && a.id === b.id && a.wo === b.wo);

/**
 * Frame of a row on which something would be dropped (E5, ADR 0529): before and after an insertion line
 * (`AblageLinie`), into a frame with a tinted surface. The row is `relative`, so that line and
 * hint lie above it without shifting it.
 */
export function ablageRahmen(ziel: Ablage | null, art: Ablage['art'], id: string): string {
  if (!trifft(ziel, art, id) || ziel.wo !== 'inside') return 'relative';
  return 'relative rounded bg-accent/10 ring-2 ring-inset ring-accent';
}

/** Is something dropped on this row? */
export function trifft(ziel: Ablage | null, art: Ablage['art'], id: string): ziel is Ablage {
  return ziel !== null && ziel.art === art && ziel.id === id;
}

// ── Steps without a mouse (ADR 0529) ────────────────────────────────────────────────────────

/**
 * A page with its subpages one place up or down — among its siblings of the same
 * level, never out of the parent block. `null` = does not work (already at the very top/bottom).
 */
export function stepBlock(
  pages: readonly NotebookEntry[],
  id: string,
  delta: 1 | -1
): Ordnung | null {
  const i = pages.findIndex((p) => p.id === id);
  if (i < 0) return null;
  const eigene = ebene(pages[i]!);
  const block = blockOf(pages, id);
  if (delta === -1) {
    for (let j = i - 1; j >= 0; j--) {
      const e = ebene(pages[j]!);
      if (e < eigene) return null;
      if (e === eigene) return placeBlock(pages, block, { id: pages[j]!.id, wo: 'before' });
    }
    return null;
  }
  const naechste = pages[i + block.length];
  if (!naechste || ebene(naechste) !== eigene) return null;
  return placeBlock(pages, block, { id: naechste.id, wo: 'after' });
}

/** A section one place up or down among its siblings. */
export function stepSection(
  sections: readonly Section[],
  path: string,
  delta: 1 | -1
): { to: string; order: string[] } | null {
  const eltern = parentPath(path);
  const geschwister = sections.filter((s) => parentPath(s.path) === eltern).map((s) => s.path);
  const i = geschwister.indexOf(path);
  const nachbar = geschwister[i + delta];
  if (i < 0 || nachbar === undefined) return null;
  return sectionDrop(sections, path, nachbar, delta === -1 ? 'before' : 'after');
}

/** Everything that can be collapsed (E3): sections with subsections. */
export const collapsibleSections = (sections: readonly Section[]): string[] =>
  sections.filter((s) => hasSubsections(sections, s.path)).map((s) => s.path);

/** Everything that can be collapsed (E3): pages with subpages. */
export const collapsiblePages = (pages: readonly NotebookEntry[]): string[] =>
  pages.filter((_, i) => hasSubpages(pages, i)).map((p) => p.id);

/**
 * Can the section be removed? Core accepts only a completely empty one (`FOLDER_NOT_EMPTY`): without
 * pages of its own **and** without subsections. Context menu and button in the page header both ask here —
 * before, the button checked only its own pages and offered “Dokumentation”, which Core then rejected.
 */
export function isEmptySection(sections: readonly Section[], path: string): boolean {
  const s = sections.find((x) => x.path === path);
  return s !== undefined && s.count === 0 && !hasSubsections(sections, path);
}
