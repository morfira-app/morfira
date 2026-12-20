import type { PageElement } from '@morfira/types';
import type { ElementInspect, PageInspect } from '../../stores/page-inspect.js';
import { collectDataSourceParams, collectDataSourceRefs } from './collect-token-refs.js';

/**
 * What the element view shows about an element (ADR 0142).
 *
 * The page reports only its **own** elements (`page.elements`). An element that a container
 * or dialog reloads as a fragment carries a gear in inspection mode just the same — and
 * its click only colored the button, because the view had nothing to draw without an entry. Then
 * this holds what the element itself knows: type, source and its dependencies. What only the page
 * knows (rows, debug row, who depends on it) stays empty instead of guessed.
 */
export function blickEintrag(seite: PageInspect, element: PageElement): ElementInspect {
  const gemeldet = seite.elements.find((e) => e.id === element.id);
  if (gemeldet) return gemeldet;
  const quelle = element.data_source as Record<string, unknown> | null;
  return {
    id: element.id,
    ref: element.ref_name,
    type: element.element_type,
    sourceType: quelle ? String(quelle['type'] ?? 'unbekannt') : null,
    ...(quelle ? { dataSource: quelle } : {}),
    rowCount: 0,
    sourceParams: quelle ? collectDataSourceParams(quelle) : [],
    dependsOn: quelle ? collectDataSourceRefs(quelle) : [],
    dependents: [],
    reloading: false,
    deferred: false,
  };
}
