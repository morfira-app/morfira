import { extractTokenRefs } from '@morfira/token-resolver';

/** Deep-scan an arbitrary JSON value for `${...}` token refs in any string it contains. */
export function collectTokenRefsDeep(value: unknown): string[] {
  const refs: string[] = [];
  const visit = (node: unknown): void => {
    if (typeof node === 'string') {
      refs.push(...extractTokenRefs(node));
    } else if (Array.isArray(node)) {
      node.forEach(visit);
    } else if (node && typeof node === 'object') {
      Object.values(node).forEach(visit);
    }
  };
  visit(value);
  return refs;
}

/**
 * The other elements' ref-names whose *data* this element depends on, i.e. that should
 * trigger a server reload of this element when they change. Scans the whole `data_source`
 * (not just `.query`) so new token-bearing data-source fields are tracked automatically.
 * Pure display/computed dependencies are handled client-side and intentionally excluded.
 */
export function collectDataSourceRefs(dataSource: unknown): string[] {
  const sources = new Set<string>();
  for (const ref of collectTokenRefsDeep(dataSource)) {
    if (!ref.startsWith('page.elements.')) continue;
    const sourceRef = ref.split('.')[2]; // page.elements.<refName>.<field>
    if (sourceRef) sources.add(sourceRef);
  }
  return Array.from(sources);
}

/**
 * The **page parameters** a data source depends on (ADR 0135).
 *
 * `collectDataSourceRefs` collects only `page.elements.*` — a source that filters on `${params.film}`
 * thus depended on nothing. It was run once on the page load and never again:
 * a row button that sets the parameter opened the dialog, and both cards in it said
 * "Keine Daten" (no data).
 */
export function collectDataSourceParams(dataSource: unknown): string[] {
  const namen = new Set<string>();
  for (const ref of collectTokenRefsDeep(dataSource)) {
    if (!ref.startsWith('params.')) continue;
    const name = ref.split('.')[1];
    if (name) namen.add(name);
  }
  return Array.from(namen);
}

/** What reads the selection of a table: `value` (the selected row) or `selectedRows`. */
const AUSWAHL_FELDER: ReadonlySet<string> = new Set(['value', 'selectedRows']);

/**
 * The elements whose **selection** another part of the page reads (ADR 0494, A8) — via a
 * placeholder `${page.elements.<ref>.value…}` / `.selectedRows` in the configuration or data source
 * of another element (the visibility is in the configuration), in a UI rule, or as the source of a UI rule that listens for
 * a value change or checks the value (`row_count` reads the rows, not the selection).
 *
 * A table without `selectable` registers nothing on click — a form that is supposed to show its row
 * stayed empty. The selection mode of such a table follows from this set.
 */
export function collectSelectionReaders(
  elements: readonly { ref_name?: string | null; config?: unknown; data_source?: unknown }[],
  uiRules: readonly {
    trigger?: { type?: string; sourceRef?: string };
    conditions?: readonly { sourceRef?: string; operator?: string }[];
  }[] = []
): Set<string> {
  const gelesen = new Set<string>();
  const ausTokens = (wert: unknown, eigener?: string | null) => {
    for (const ref of collectTokenRefsDeep(wert)) {
      const [wurzel, bereich, name, feld] = ref.split('.');
      if (wurzel !== 'page' || bereich !== 'elements' || !name || !feld) continue;
      if (name !== eigener && AUSWAHL_FELDER.has(feld)) gelesen.add(name);
    }
  };
  for (const el of elements) {
    ausTokens([el.config, el.data_source], el.ref_name);
  }
  for (const regel of uiRules) {
    ausTokens(regel);
    if (regel.trigger?.type === 'value_change' && regel.trigger.sourceRef) {
      gelesen.add(regel.trigger.sourceRef);
    }
    for (const bedingung of regel.conditions ?? []) {
      if (bedingung.sourceRef && bedingung.operator !== 'row_count')
        gelesen.add(bedingung.sourceRef);
    }
  }
  return gelesen;
}
