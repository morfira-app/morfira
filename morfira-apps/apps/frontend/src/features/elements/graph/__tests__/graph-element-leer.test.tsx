import { describe, it, expect, vi, beforeAll, afterEach } from 'vitest';
import { createElement } from 'react';
import { createRoot, type Root } from 'react-dom/client';
import type { ContextTree, PageElement } from '@morfira/types';

import '../../../../lib/i18n.js';
import en from '../../../../locales/en.json';

/**
 * ADR 0455 (N4) — the graph element with empty data. `initialData[0] ?? {}` created a new row per render,
 * on which layout, fitting and the effect that sets the section hung: In the
 * note administration about 156 console errors “Maximum update depth exceeded” appeared. The parent
 * passes a **new** empty array on every render — like the page when it redraws.
 */
vi.mock('@tanstack/react-router', () => ({ useNavigate: () => vi.fn() }));

const { default: GraphElement } = await import('../GraphElement.js');
const { PageContextProvider } = await import('../../../page-context/PageContextProvider.js');

const kontext = {
  params: {},
  page: { PAGE_ID: 1, PAGE_NAME: 'Graph', PAGE_SLUG: 'graph', elements: {} },
  user: { USERNAME: 't' },
  app: { APP_ID: 1, APP_NAME: 'Wissen', APP_SLUG: 'wissen' },
  sys: {},
  flow: {},
} as unknown as ContextTree;

const element = {
  id: 3,
  element_type: 'graph',
  ref_name: 'graph',
  config: { title: 'Netz', itemUrl: '/wissen/notizen?note_id=${row.id}' },
  data_source: null,
} as unknown as PageElement;

let container: HTMLDivElement;
let root: Root;
// Deliberately without `act`: An effect loop continues synchronously under `act` and would hang the test,
// instead of letting it go red. Outside `act` React schedules the effects itself — the loop
// becomes countable, and the hang-up ends it.
beforeAll(() => {
  (globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = false;
});
afterEach(() => {
  root.unmount();
  container.remove();
  vi.restoreAllMocks();
});
const warte = (ms: number) => new Promise((r) => setTimeout(r, ms));

const zeichne = () =>
  createElement(PageContextProvider, {
    initialContext: kontext,
    children: createElement(GraphElement, {
      element,
      initialData: [], // a new array on every call
      appId: 1,
      pageId: 1,
    } as never),
  });

describe('Graph-Element ohne Daten (ADR 0455)', () => {
  it('rendert ohne Endlosschleife und zeigt den Leerhinweis — auch nach erneutem Rendern', async () => {
    const fehler = vi.spyOn(console, 'error').mockImplementation(() => undefined);
    container = document.createElement('div');
    document.body.appendChild(container);
    root = createRoot(container);
    root.render(zeichne());
    await warte(150);
    root.render(zeichne());
    await warte(150);
    root.render(zeichne());
    await warte(150);

    const tiefe = fehler.mock.calls.filter((c) =>
      c.some((a) => String(a instanceof Error ? a.message : a).includes('Maximum update depth'))
    );
    expect(tiefe).toHaveLength(0);
    expect(container.textContent).toContain(en.graph.noNodes);
  });
});
