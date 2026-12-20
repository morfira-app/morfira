import type { PageLayout } from '@morfira/types';
import type { EditorElement } from './editor-store.js';

/**
 * Editing container children in the editor — the one calculation for the slot editor in the
 * properties panel and the stage on the canvas (ADR 0362/0363).
 *
 * Five types carry element IDs as children, in two forms: one slot `children`
 * (container, form, dialog) or a list of slots with `label` and `children` (tabs → `tabs`,
 * wizard → `steps`). A **slot** here is both: a tab, a step or the single
 * `children`. The stored format stays unchanged; additional keys of a tab
 * (such as an icon) travel through.
 *
 * Pure, so that inserting, moving and the cycle lock can be tested without DOM and dnd-kit.
 */

export type FachForm = 'liste' | 'einzeln';

/** Where a container type keeps its children. */
const CONTAINER: Record<string, { form: FachForm; key: 'tabs' | 'steps' | 'children' }> = {
  tabs: { form: 'liste', key: 'tabs' },
  wizard: { form: 'liste', key: 'steps' },
  container: { form: 'einzeln', key: 'children' },
  form: { form: 'einzeln', key: 'children' },
  dialog: { form: 'einzeln', key: 'children' },
};

export interface Fach {
  /** Label of the tab/step; `null` for the one slot of container/form/dialog. */
  label: string | null;
  children: number[];
  /** Further keys of the entry, written back unchanged. */
  rest: Record<string, unknown>;
}

/** Location of a child: container, slot index, position in the slot. */
export interface KindOrt {
  containerId: number;
  fach: number;
  index: number;
}

export function istContainer(elementType: string): boolean {
  return elementType in CONTAINER;
}

/** `liste` (list; tabs, steps) or `einzeln` (single; container, form, dialog); `null` for non-containers. */
export function fachForm(elementType: string): FachForm | null {
  return CONTAINER[elementType]?.form ?? null;
}

const zahlen = (v: unknown): number[] =>
  Array.isArray(v) ? v.filter((x): x is number => typeof x === 'number') : [];

/** The slots of an element; a non-container has none. */
export function faecher(el: Pick<EditorElement, 'element_type' | 'config'>): Fach[] {
  const art = CONTAINER[el.element_type];
  if (!art) return [];
  const roh = (el.config as Record<string, unknown>)[art.key];
  if (art.form === 'einzeln') return [{ label: null, children: zahlen(roh), rest: {} }];
  if (!Array.isArray(roh)) return [];
  return roh.map((eintrag) => {
    const e = eintrag && typeof eintrag === 'object' ? (eintrag as Record<string, unknown>) : {};
    const { label, children, ...rest } = e;
    return { label: typeof label === 'string' ? label : '', children: zahlen(children), rest };
  });
}

/** The config patch that stores `liste` as the slots of this container type. */
export function faecherPatch(elementType: string, liste: Fach[]): Record<string, unknown> {
  const art = CONTAINER[elementType];
  if (!art) return {};
  if (art.form === 'einzeln') return { children: liste[0]?.children ?? [] };
  return {
    [art.key]: liste.map((f) => ({ ...f.rest, label: f.label ?? '', children: f.children })),
  };
}

function mitFaechern(el: EditorElement, liste: Fach[]): EditorElement {
  return { ...el, config: { ...el.config, ...faecherPatch(el.element_type, liste) } };
}

/** Where `kindId` stands as a child — `null` if it is not a container child. */
export function elternVon(elements: readonly EditorElement[], kindId: number): KindOrt | null {
  for (const el of elements) {
    const liste = faecher(el);
    for (let f = 0; f < liste.length; f++) {
      const index = liste[f]!.children.indexOf(kindId);
      if (index >= 0) return { containerId: el.id, fach: f, index };
    }
  }
  return null;
}

/** All IDs contained in `id` (also across levels) — without `id` itself. */
export function nachkommen(elements: readonly EditorElement[], id: number): Set<number> {
  const nachId = new Map(elements.map((e) => [e.id, e]));
  const out = new Set<number>();
  const offen = [id];
  while (offen.length) {
    const el = nachId.get(offen.pop()!);
    if (!el) continue;
    for (const f of faecher(el)) {
      for (const k of f.children) {
        if (out.has(k) || k === id) continue;
        out.add(k);
        offen.push(k);
      }
    }
  }
  return out;
}

/** All IDs that any container holds as a child. */
export function alleKinder(elements: readonly EditorElement[]): Set<number> {
  return new Set(elements.flatMap((el) => faecher(el).flatMap((f) => f.children)));
}

/** Removes `kindIds` from every container of the page. */
export function kinderAustragen(
  elements: readonly EditorElement[],
  kindIds: ReadonlySet<number>
): EditorElement[] {
  return elements.map((el) => {
    const liste = faecher(el);
    if (!liste.some((f) => f.children.some((k) => kindIds.has(k)))) return el;
    return mitFaechern(
      el,
      liste.map((f) => ({ ...f, children: f.children.filter((k) => !kindIds.has(k)) }))
    );
  });
}

/** May `kindId` go into `containerId`? Not into itself and not into one of its own descendants. */
export function darfHinein(
  elements: readonly EditorElement[],
  kindId: number,
  containerId: number
): boolean {
  if (kindId === containerId) return false;
  const ziel = elements.find((e) => e.id === containerId);
  if (!ziel || !istContainer(ziel.element_type)) return false;
  return !nachkommen(elements, kindId).has(containerId);
}

/**
 * Place `kindId` at `index` in slot `fach` of `containerId` — previously taken out of every other container.
 * Moving within the same slot accounts for the index after removal. `null` if the
 * move is not allowed (cycle, not a container, slot missing).
 */
export function kindEinfuegen(
  elements: readonly EditorElement[],
  kindId: number,
  ziel: KindOrt
): EditorElement[] | null {
  if (!darfHinein(elements, kindId, ziel.containerId)) return null;
  const vorher = elternVon(elements, kindId);
  const ohne = kinderAustragen(elements, new Set([kindId]));
  const container = ohne.find((e) => e.id === ziel.containerId)!;
  const liste = faecher(container);
  const fach = liste[ziel.fach];
  if (!fach) return null;
  // `ziel.index` counts in the slot as it looked BEFORE removal (the stage's insertion marker).
  const imSelbenFach =
    vorher && vorher.containerId === ziel.containerId && vorher.fach === ziel.fach;
  const korrigiert = imSelbenFach && vorher.index < ziel.index ? ziel.index - 1 : ziel.index;
  const index = Math.max(0, Math.min(korrigiert, fach.children.length));
  const kinder = [...fach.children];
  kinder.splice(index, 0, kindId);
  const neu = liste.map((f, i) => (i === ziel.fach ? { ...f, children: kinder } : f));
  return ohne.map((e) => (e.id === ziel.containerId ? mitFaechern(e, neu) : e));
}

/** Removes the layout entries of `ids` from all breakpoints. */
export function ausLayouts<K extends string>(
  layouts: Record<K, PageLayout>,
  ids: ReadonlySet<number>
): Record<K, PageLayout> {
  return Object.fromEntries(
    (Object.keys(layouts) as K[]).map((k) => [
      k,
      { ...layouts[k], items: layouts[k].items.filter((i) => !ids.has(i.elementId)) },
    ])
  ) as Record<K, PageLayout>;
}

/** The first free row below everything — that is where an element that leaves the container lands. */
export function freieZeile(layout: PageLayout): number {
  return layout.items.reduce((max, i) => Math.max(max, i.y + i.h), 0);
}

/** What a tile says about its element: label, title or start of the text — otherwise `null`. */
export function kachelBeschriftung(el: Pick<EditorElement, 'config'>): string | null {
  const c = el.config as Record<string, unknown>;
  for (const key of ['label', 'title', 'text', 'content']) {
    const v = c[key];
    if (typeof v === 'string' && v.trim()) {
      const text = v
        .replace(/<[^>]*>/g, ' ')
        .replace(/\s+/g, ' ')
        .trim();
      return text.length > 40 ? `${text.slice(0, 39)}…` : text;
    }
  }
  return null;
}
