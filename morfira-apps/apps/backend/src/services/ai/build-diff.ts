import type { AppBundle, BundlePage, BundleElement } from '@morfira/zod-schemas';

/**
 * Structural diff of two app export bundles (N4, ADR 0041). Pure function over the `exportApp`
 * bundles (before/after of a builder run): it answers “what did the AI build change?” for the
 * change overview + the one-click revert. The frontend builds the display text from the counts
 * (i18n stays up front); only structured data travels here. **Workflows** are global/cross-app and
 * NOT part of the app bundle — they deliberately do not appear in the diff.
 */

/** Added/removed/changed per object kind (natural keys as lists). */
export interface DiffBuckets {
  added: string[];
  removed: string[];
  changed: string[];
}

export interface BuildDiff {
  pages: DiffBuckets;
  /** Element changes aggregated across all common pages (counts, not keys). */
  elements: { added: number; removed: number; changed: number };
  actions: DiffBuckets;
  collections: DiffBuckets;
  variables: DiffBuckets;
  reports: DiffBuckets;
  connectors: DiffBuckets;
  hasChanges: boolean;
}

/** Canonical JSON representation (recursively sorted keys) — stable equality comparison. */
function canonical(value: unknown): string {
  if (value === null || typeof value !== 'object') return JSON.stringify(value) ?? 'null';
  if (Array.isArray(value)) return `[${value.map(canonical).join(',')}]`;
  const obj = value as Record<string, unknown>;
  const keys = Object.keys(obj).sort();
  return `{${keys.map((k) => `${JSON.stringify(k)}:${canonical(obj[k])}`).join(',')}}`;
}

const emptyBuckets = (): DiffBuckets => ({ added: [], removed: [], changed: [] });

/** Generic key diff: added/removed over the key sets, changed via canonical equality. */
function diffByKey<T>(before: T[], after: T[], keyOf: (item: T) => string): DiffBuckets {
  const b = new Map(before.map((i) => [keyOf(i), i]));
  const a = new Map(after.map((i) => [keyOf(i), i]));
  const buckets = emptyBuckets();
  for (const [k, av] of a) {
    const bv = b.get(k);
    if (bv === undefined) buckets.added.push(k);
    else if (canonical(av) !== canonical(bv)) buckets.changed.push(k);
  }
  for (const k of b.keys()) if (!a.has(k)) buckets.removed.push(k);
  return buckets;
}

/** Natural element key within a page: `ref_name`, otherwise position-based. */
function elementKey(el: BundleElement, index: number): string {
  return el.ref_name ? `ref:${el.ref_name}` : `@${index}:${el.element_type}`;
}

/** Aggregates element changes across the pages present in both bundles. */
function diffElements(before: BundlePage[], after: BundlePage[]): BuildDiff['elements'] {
  const beforeBySlug = new Map(before.map((p) => [p.slug, p]));
  let added = 0;
  let removed = 0;
  let changed = 0;
  for (const ap of after) {
    const bp = beforeBySlug.get(ap.slug);
    // New page: its elements count as "added" (the page itself is in the pages bucket).
    const beforeEls = bp?.elements ?? [];
    const bMap = new Map(beforeEls.map((el, i) => [elementKey(el, i), el]));
    const aMap = new Map(ap.elements.map((el, i) => [elementKey(el, i), el]));
    for (const [k, av] of aMap) {
      const bv = bMap.get(k);
      if (bv === undefined) added += 1;
      else if (canonical(av) !== canonical(bv)) changed += 1;
    }
    for (const k of bMap.keys()) if (!aMap.has(k)) removed += 1;
  }
  return { added, removed, changed };
}

const anyChange = (b: DiffBuckets): boolean =>
  b.added.length > 0 || b.removed.length > 0 || b.changed.length > 0;

/** Produces the structural diff of two app bundles (before → after). */
export function diffAppBundles(before: AppBundle, after: AppBundle): BuildDiff {
  const pages = diffByKey(before.pages, after.pages, (p) => p.slug);
  const elements = diffElements(before.pages, after.pages);
  const actions = diffByKey(before.actions ?? [], after.actions ?? [], (x) => x.name);
  const collections = diffByKey(
    before.recordSchemas ?? [],
    after.recordSchemas ?? [],
    (x) => x.collection
  );
  const variables = diffByKey(before.variables ?? [], after.variables ?? [], (x) => x.key);
  const reports = diffByKey(before.reports ?? [], after.reports ?? [], (x) => x.name);
  const connectors = diffByKey(before.connectors ?? [], after.connectors ?? [], (x) => x.name);

  const hasChanges =
    anyChange(pages) ||
    elements.added + elements.removed + elements.changed > 0 ||
    anyChange(actions) ||
    anyChange(collections) ||
    anyChange(variables) ||
    anyChange(reports) ||
    anyChange(connectors);

  return { pages, elements, actions, collections, variables, reports, connectors, hasChanges };
}
