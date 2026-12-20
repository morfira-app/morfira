import type { ConfigFacet, ConfigFieldRank, ConfigSchemaField } from '@morfira/types';

/**
 * The canon of the properties order (ADR 0082) — one source for the editor and for the
 * guard that checks the schema against it.
 *
 * The order is the question the builder asks: what is in it? Where do the values come from?
 * What does it look like? How is it ordered? What can you do? What leaves the element? It is the same for
 * each of the 61 elements — before there were 37 different ones, because it was never set but
 * fell out of the number of the first field of each group.
 */
export const FACET_ORDER: readonly ConfigFacet[] = [
  'Inhalt',
  'Daten',
  'Darstellung',
  'Ordnung',
  'Verhalten',
  'Ausgabe',
];

/**
 * `sort_order = group number × 1000 + position × 10`. The number thus carries the group membership:
 * a new field finds its place without renumbering, and a collision is ruled out.
 */
export const FACET_BASE = 1000;

export function facetIndex(facet: ConfigFacet): number {
  return FACET_ORDER.indexOf(facet) + 1;
}

/** The number range of a group, both bounds inclusive. */
export function facetRange(facet: ConfigFacet): [number, number] {
  const n = facetIndex(facet);
  return [n * FACET_BASE, n * FACET_BASE + FACET_BASE - 1];
}

/**
 * Field keys that mean the same in **every** element and are therefore named the same everywhere.
 * `label` used to be called "Bezeichnung" (designation) twelve times, "Beschriftung" (label) seven times and once "Überschrift" (heading).
 *
 * Deliberately not included: `columns`, `confirm`, `fields` — they mean different things depending on the element
 * (`kanban.columns` is an order, `metric-group.columns` a count). A
 * Duden (German standard dictionary) that enforces identical names where there is no identity creates the next confusion.
 */
export const FIELD_DUDEN: Readonly<Record<string, string>> = {
  label: 'Bezeichnung',
  title: 'Titel',
  helpText: 'Hilfetext',
  placeholder: 'Platzhalter',
  defaultValue: 'Standardwert',
  variant: 'Stil',
  required: 'Pflichtfeld',
  autoApply: 'Automatisch anwenden',
  debounceMs: 'Verzögerung (ms)',
  saveActionId: 'Speichern über Aktion',
  submitActionId: 'Speichern über Aktion',
  reloadRefs: 'Danach neu laden',
};

export const RANKS: readonly ConfigFieldRank[] = ['primary', 'normal', 'expert'];

/** Group of a field; a field without a group falls into "Inhalt" (Content) — visible instead of vanished. */
export function facetOf(field: ConfigSchemaField): ConfigFacet {
  const g = field.definition.group;
  return g && FACET_ORDER.includes(g) ? g : 'Inhalt';
}

export function rankOf(field: ConfigSchemaField): ConfigFieldRank {
  const r = field.definition.rank;
  return r && RANKS.includes(r) ? r : 'normal';
}

export interface FacetGroup {
  facet: ConfigFacet;
  /** Drawers in the order of their first field; `null` = fields without a drawer. */
  drawers: Array<{ name: string | null; fields: ConfigSchemaField[] }>;
  /** All fields of the group, in panel order. */
  fields: ConfigSchemaField[];
}

/**
 * Groups the schema into the canonical order of groups. Empty groups are dropped — but a group that
 * exists always sits in the same place. That is the whole point: **position means something.**
 */
export function groupByFacet(schema: readonly ConfigSchemaField[]): FacetGroup[] {
  const out: FacetGroup[] = [];
  for (const facet of FACET_ORDER) {
    const fields = schema.filter((f) => facetOf(f) === facet);
    if (fields.length === 0) continue;
    const drawers: FacetGroup['drawers'] = [];
    for (const f of fields) {
      const name = f.definition.drawer ?? null;
      const existing = drawers.find((d) => d.name === name);
      if (existing) existing.fields.push(f);
      else drawers.push({ name, fields: [f] });
    }
    out.push({ facet, drawers, fields });
  }
  return out;
}

/**
 * Does the field take effect in the current state? With the button, "Ziel-Adresse" (target address) and "Ereignis-Name" (event name)
 * were always there, even when a flow is started and both do nothing.
 *
 * The operators have always been in the type, but only equality was evaluated — a type that promises
 * something the code cannot do is a trap. `in` carries the multi-valued case
 * (`chart.options.stacked` takes effect for bars **and** line).
 */
export function isFieldVisible(field: ConfigSchemaField, values: Record<string, unknown>): boolean {
  const dep = field.definition.dependsOn;
  if (!dep) return true;
  const actual = readPath(values, dep.field);
  switch (dep.operator ?? '==') {
    case 'exists':
      return actual !== undefined && actual !== null && actual !== '';
    case '!=':
      return !looseEquals(actual, dep.value);
    case 'in':
      return Array.isArray(dep.value) && dep.value.some((v) => looseEquals(actual, v));
    default:
      return looseEquals(actual, dep.value);
  }
}

/** Form values lie flat under the dotted key, stored configs nested. */
function readPath(obj: Record<string, unknown>, path: string): unknown {
  if (path in obj) return obj[path];
  let current: unknown = obj;
  for (const part of path.split('.')) {
    if (typeof current !== 'object' || current === null) return undefined;
    current = (current as Record<string, unknown>)[part];
  }
  return current;
}

/** `'true'` from a select and `true` from a checkbox mean the same thing. */
function looseEquals(a: unknown, b: unknown): boolean {
  return a === b || String(a) === String(b);
}
