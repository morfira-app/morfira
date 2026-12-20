/**
 * Children of a container — the one reading for viewer, tools and permissions.
 *
 * Three forms carry element identifiers as children: `children` (container, dialog, form),
 * `tabs[].children` (tabs) and `steps[].children` (assistant). Whoever read only `children`
 * overlooked tabs and assistant — on 2026-10-30 on the page “Bücher” (books) every field of the tab
 * “Neues Buch” (new book) stood open a second time below the tabs. Pure, so that backend and
 * frontend read the same calculation (before, the function lived only in the backend, with the
 * element permissions, ADR 0336).
 */

/** The child identifiers of a container: `children`, `tabs[].children`, `steps[].children`. */
export function kindKennungen(config: unknown): number[] {
  if (!config || typeof config !== 'object') return [];
  const c = config as Record<string, unknown>;
  const zahlen = (v: unknown) =>
    Array.isArray(v) ? v.filter((x): x is number => typeof x === 'number') : [];
  const out = zahlen(c['children']);
  for (const key of ['tabs', 'steps']) {
    const liste = c[key];
    if (!Array.isArray(liste)) continue;
    for (const eintrag of liste) {
      if (eintrag && typeof eintrag === 'object') {
        out.push(...zahlen((eintrag as Record<string, unknown>)['children']));
      }
    }
  }
  return out;
}

/**
 * The children of a container **per compartment** — a tab, a step or the one compartment `children`.
 * Whoever wants to know what can stand side by side (ADR 0370) needs the compartments separately;
 * `kindKennungen` throws them together.
 */
export function fachKennungen(config: unknown): number[][] {
  if (!config || typeof config !== 'object') return [];
  const c = config as Record<string, unknown>;
  const zahlen = (v: unknown) =>
    Array.isArray(v) ? v.filter((x): x is number => typeof x === 'number') : [];
  const out: number[][] = [];
  if (Array.isArray(c['children'])) out.push(zahlen(c['children']));
  for (const key of ['tabs', 'steps']) {
    const liste = c[key];
    if (!Array.isArray(liste)) continue;
    for (const eintrag of liste) {
      if (eintrag && typeof eintrag === 'object') {
        out.push(zahlen((eintrag as Record<string, unknown>)['children']));
      }
    }
  }
  return out;
}

/** All element identifiers of a page that a container places — they do not belong in the grid. */
export function containerKinder(elements: ReadonlyArray<{ config: unknown }>): Set<number> {
  return new Set(elements.flatMap((el) => kindKennungen(el.config)));
}
