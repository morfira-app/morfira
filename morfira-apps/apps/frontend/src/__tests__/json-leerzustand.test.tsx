import { describe, it, expect, vi, beforeAll, afterEach } from 'vitest';
import { createElement, act } from 'react';
import { createRoot, type Root } from 'react-dom/client';
import type { PageElement } from '@morfira/types';

/**
 * Result field without a value (ADR 0457, P4).
 *
 * Before, a dark box “Noch kein Ergebnis.” (no result yet) stood at full height on the page — the sentence as a
 * German literal bypassing i18n, and with a data source without rows not even that, but `[]`.
 * The promise: without a value a calm empty state in page color, with a value the box with `<pre>`.
 */

vi.mock('react-i18next', async (orig) => ({
  ...(await orig<typeof import('react-i18next')>()),
  useTranslation: () => ({
    t: (key: string, p?: Record<string, unknown>) => (p ? `${key} ${JSON.stringify(p)}` : key),
    i18n: { language: 'de' },
  }),
}));
vi.mock('@tanstack/react-router', () => ({ useNavigate: () => vi.fn(), useParams: () => ({}) }));

const { default: JsonElement, jsonOhneWert } =
  await import('../features/elements/json/JsonElement.js');
const { kalenderUmgebung } = await import('./kalender-umgebung.js');

let container: HTMLDivElement | undefined;
let root: Root | undefined;
beforeAll(() => {
  (globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;
});
afterEach(() => {
  if (root) act(() => root!.unmount());
  container?.remove();
  root = undefined;
  container = undefined;
});

const element = (config: Record<string, unknown>, dataSource: unknown = null) =>
  ({
    id: 9,
    page_id: 1,
    ref_name: 'ergebnis',
    element_type: 'json',
    config,
    data_source: dataSource,
  }) as unknown as PageElement;

function zeige(el: PageElement, initialData: unknown[]) {
  container = document.createElement('div');
  document.body.appendChild(container);
  root = createRoot(container);
  act(() => {
    root!.render(
      kalenderUmgebung(createElement(JsonElement, { element: el, initialData } as never))
    );
  });
  return container;
}

const DUNKEL = /bg-gray-900|border-gray-800/;

describe('json ohne Wert', () => {
  it('Wert-Referenz vor dem ersten Ergebnis: Leerhinweis, kein Kasten, kein <pre>', () => {
    const c = zeige(element({ valueRef: 'noch_nichts' }), []);
    expect(c.querySelector('pre')).toBeNull();
    expect(c.innerHTML).not.toMatch(DUNKEL);
    expect(c.querySelector('[data-json-leer]')).not.toBeNull();
    expect(c.textContent).toContain('jsonElement.noResult');
    expect(c.textContent).not.toContain('Noch kein Ergebnis');
  });

  it('Datenquelle ohne Zeilen: Leerzustand der Quelle statt „[]“ im Kasten', () => {
    const c = zeige(element({}, { type: 'api', endpoint: '/x' }), []);
    expect(c.querySelector('pre')).toBeNull();
    expect(c.innerHTML).not.toMatch(DUNKEL);
    expect(c.textContent).toContain('emptyState.no-rows.title');
  });

  it('mit Wert: der Kasten mit <pre> und übersetzter Zeilenzahl', () => {
    const c = zeige(element({}, { type: 'api', endpoint: '/x' }), [{ a: 1 }]);
    expect(c.querySelector('pre')?.textContent).toContain('"a": 1');
    expect(c.innerHTML).toMatch(DUNKEL);
    expect(c.textContent).toContain('jsonElement.rows {"count":1}');
    expect(c.textContent).not.toContain('Zeile(n)');
  });

  it('die Regel: leer ist null/undefined und — nur bei der Zeilen-Quelle — ein leeres Array', () => {
    expect(jsonOhneWert(null, false)).toBe(true);
    expect(jsonOhneWert(undefined, true)).toBe(true);
    expect(jsonOhneWert([], true)).toBe(true);
    expect(jsonOhneWert([], false)).toBe(false);
    expect(jsonOhneWert({}, true)).toBe(false);
    expect(jsonOhneWert(0, false)).toBe(false);
  });
});
