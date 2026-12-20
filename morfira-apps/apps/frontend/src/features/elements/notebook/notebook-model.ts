/**
 * The notebook's model (ADR 0380) — pure, so that the rules are testable: sections are the
 * folders of the pages (Core knows no empty folders), a page belongs to exactly
 * its folder, and a new page gets a title that does not exist yet.
 */
import type { NotebookSectionColor } from '@morfira/zod-schemas';

export type Sichtbarkeit = 'shared' | 'private';

export interface NotebookEntry {
  id: string;
  title: string;
  /** Path relative to the element's area; `null` = top level. */
  folder: string | null;
  visibility: Sichtbarkeit;
  owner: string | null;
  updatedAt: string | null;
  /** Position in the section (Core ADR-067); `null` = after the ordered ones, by title. */
  position?: number | null;
  /** Indentation as a subpage, 0–3 (ADR 0524; block rules in `notebook-tree.ts`). */
  indent?: number;
  /** Further names from `aliases:` under which a `[[link]]` hits the page (Core ADR-076). */
  aliases?: string[];
  /** Icon from the property `icon:` (ADR 0529) — emoji or `<set>:<name>`. */
  icon?: string | null;
}

/** A created section — also one without a page; color and icon apply to all (ADR 0529). */
export interface NotebookFolder {
  path: string;
  position: number | null;
  color?: NotebookSectionColor | null;
  icon?: string | null;
}

export interface NotebookNote extends NotebookEntry {
  bodyMd: string;
  version: number | null;
  /** Text a model wrote went into this page — writing aid or an accepted AI proposal (ADR 0619). */
  aiAssisted?: boolean;
  backlinks: { id: string; title: string }[];
  openProposals: number;
  /** Open comments on the page (ADR 0521). */
  openComments?: number;
  indexError: string | null;
  /** “Zuständig: anna · …” (responsible: anna · …) (Core ADR-061). */
  stewardshipLabel?: string | null;
  /** “Belegt 12× in Antworten” (cited 12× in answers) (Core ADR-059). */
  citationLabel?: string | null;
  ownStewardUser?: string | null;
  ownStewardGroup?: string | null;
  ownReviewIntervalDays?: number | null;
}

export interface Section {
  /** Full path relative to the area, e.g. “Kunden/Meier”. */
  path: string;
  /** Last piece of the path — as it stands in the list. */
  name: string;
  depth: number;
  /** Pages directly in this section. */
  count: number;
  /** Position among the siblings; `null` = after the ordered ones, by name. */
  position: number | null;
  color: NotebookSectionColor | null;
  icon: string | null;
}

const vergleich = (a: string, b: string) => a.localeCompare(b, 'de', { sensitivity: 'base' });

/** Ordered first (by position), then the rest by name — pages like sections. */
function nachPlatz<T>(name: (x: T) => string, platz: (x: T) => number | null | undefined) {
  return (a: T, b: T) => {
    const pa = platz(a);
    const pb = platz(b);
    if (pa != null && pb != null && pa !== pb) return pa - pb;
    if (pa != null && pb == null) return -1;
    if (pa == null && pb != null) return 1;
    return vergleich(name(a), name(b));
  };
}

/**
 * All sections including intermediate levels, in tree order: “Kunden/Meier” brings “Kunden” along,
 * even if no page lies there itself. Created sections (`folders`, Core ADR-067) stand there
 * even without a page and bring their position along; siblings order by position, then name.
 */
export function sectionsOf(
  entries: readonly NotebookEntry[],
  folders: readonly NotebookFolder[] = []
): Section[] {
  const zahl = new Map<string, number>();
  const platz = new Map<string, number | null>();
  const stil = new Map<string, Pick<Section, 'color' | 'icon'>>();
  const merke = (pfad: string) => {
    const teile = pfad.split('/');
    for (let i = 1; i <= teile.length; i++) {
      const p = teile.slice(0, i).join('/');
      if (!zahl.has(p)) zahl.set(p, 0);
    }
  };
  for (const f of folders) {
    merke(f.path);
    platz.set(f.path, f.position);
    stil.set(f.path, { color: f.color ?? null, icon: f.icon ?? null });
  }
  for (const e of entries) {
    if (!e.folder) continue;
    merke(e.folder);
    zahl.set(e.folder, (zahl.get(e.folder) ?? 0) + 1);
  }
  const knoten = [...zahl.entries()].map(([path, count]) => {
    const teile = path.split('/');
    return {
      path,
      name: teile[teile.length - 1] ?? path,
      depth: teile.length - 1,
      count,
      position: platz.get(path) ?? null,
      color: stil.get(path)?.color ?? null,
      icon: stil.get(path)?.icon ?? null,
    };
  });
  // Depth-first search over the parents: children directly below their parent, siblings by position.
  const kinder = new Map<string, Section[]>();
  for (const k of knoten) {
    const eltern = k.path.includes('/') ? k.path.slice(0, k.path.lastIndexOf('/')) : '';
    kinder.set(eltern, [...(kinder.get(eltern) ?? []), k]);
  }
  const ordnen = nachPlatz<Section>(
    (x) => x.name,
    (x) => x.position
  );
  const out: Section[] = [];
  const besuche = (eltern: string) => {
    for (const k of [...(kinder.get(eltern) ?? [])].sort(ordnen)) {
      out.push(k);
      besuche(k.path);
    }
  };
  besuche('');
  return out;
}

/** The pages directly in `folder` (`null` = top level): ordered ones by position, then by title. */
export function pagesIn(entries: readonly NotebookEntry[], folder: string | null): NotebookEntry[] {
  return entries
    .filter((e) => (e.folder ?? null) === folder)
    .sort(
      nachPlatz<NotebookEntry>(
        (x) => x.title,
        (x) => x.position
      )
    );
}

/**
 * The parent pages of a page, from outside in (pure, ADR 0523): per level the nearest less
 * indented page before it. Subpages are indentation, not a stored relationship (ADR 0382) —
 * so what the list shows applies.
 */
export function parentsOf(
  pages: readonly NotebookEntry[],
  id: string
): { id: string; title: string }[] {
  const pos = pages.findIndex((p) => p.id === id);
  if (pos < 0) return [];
  const eltern: { id: string; title: string }[] = [];
  let ebene = pages[pos]?.indent ?? 0;
  for (let i = pos - 1; i >= 0 && ebene > 0; i--) {
    const p = pages[i];
    if (p && (p.indent ?? 0) < ebene) {
      eltern.unshift({ id: p.id, title: p.title });
      ebene = p.indent ?? 0;
    }
  }
  return eltern;
}

/** A section path as segments: “Kunden/Meier” → Kunden, Kunden/Meier (pure, ADR 0523). */
export function sectionTrail(path: string | null): { path: string; name: string }[] {
  if (!path) return [];
  const teile = path.split('/');
  return teile.map((name, i) => ({ path: teile.slice(0, i + 1).join('/'), name }));
}

/** A title that does not exist in the notebook yet: “Neue Seite”, “Neue Seite 2”, … */
export function freeTitle(entries: readonly NotebookEntry[], base: string): string {
  const belegt = new Set(entries.map((e) => e.title.trim().toLowerCase()));
  if (!belegt.has(base.toLowerCase())) return base;
  for (let i = 2; ; i++) {
    const kandidat = `${base} ${i}`;
    if (!belegt.has(kandidat.toLowerCase())) return kandidat;
  }
}

/** A section name works as a folder: not empty, no slash at the edge, no “..”. */
export function cleanSectionName(raw: string): string | null {
  const teile = raw
    .split('/')
    .map((t) => t.trim())
    .filter((t) => t !== '');
  if (teile.length === 0 || teile.some((t) => t === '.' || t === '..')) return null;
  return teile.join('/');
}

/**
 * Where a `[[link]]` leads: name, lowercase → identifier of the page (Core ADR-076).
 *
 * First the aliases, then the titles — so a title overrides an alias of the same name, as in
 * Core: an alias is not an identity. If two pages carry the same alias, the first by title
 * wins, so that the click leads where the graph also draws the edge.
 */
export function linkTargets(
  entries: readonly { id: string; title: string; aliases?: readonly string[] }[]
): Map<string, string> {
  const map = new Map<string, string>();
  const byTitle = [...entries].sort((a, b) => (a.title < b.title ? -1 : a.title > b.title ? 1 : 0));
  for (const e of byTitle) {
    for (const alias of e.aliases ?? []) {
      const key = alias.trim().toLowerCase();
      if (key && !map.has(key)) map.set(key, e.id);
    }
  }
  for (const e of entries) map.set(e.title.trim().toLowerCase(), e.id);
  return map;
}
