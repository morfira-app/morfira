import { describe, it, expect, vi, beforeAll, afterEach } from 'vitest';
import { act, createElement } from 'react';
import { createRoot, type Root } from 'react-dom/client';
import type { ContextTree, PageElement } from '@morfira/types';

import '../../../../lib/i18n.js';

/**
 * The knowledge network for working (ADR 0531): color and filter by
 * section, keyword filter, search, arrows, missing pages hollow, share connected in the header.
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
  config: {
    title: 'Netz',
    groupField: 'folder',
    tagsField: 'tags',
    missingField: 'missing',
    directed: true,
  },
  data_source: null,
} as unknown as PageElement;

const ZEILE = [
  {
    nodes: [
      { id: 'a', title: 'Emotionale Intelligenz', folder: 'Lernen/PVP', tags: ['emotionen'] },
      { id: 'b', title: 'Daniel Goleman', folder: 'Lernen', tags: [] },
      { id: 'c', title: 'Dach Meier', folder: 'Kunden', tags: [] },
      { id: 'd', title: 'Allein', folder: 'Kunden', tags: [] },
      { id: 'missing:gerüst', title: 'Gerüst', missing: true },
    ],
    edges: [
      { from: 'a', to: 'b' },
      { from: 'c', to: 'b' },
      { from: 'c', to: 'missing:gerüst' },
    ],
  },
];

let container: HTMLDivElement;
let root: Root;
beforeAll(() => {
  (globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;
});
afterEach(() => {
  act(() => root.unmount());
  container.remove();
});

async function zeige() {
  container = document.createElement('div');
  document.body.appendChild(container);
  root = createRoot(container);
  await act(async () => {
    root.render(
      createElement(PageContextProvider, {
        initialContext: kontext,
        children: createElement(GraphElement, {
          element,
          initialData: ZEILE,
          appId: 1,
          pageId: 1,
        } as never),
      })
    );
  });
}

const knoten = () => container.querySelectorAll('[data-testid="graph-node"]').length;
const gruppe = (name: string) =>
  [...container.querySelectorAll('[data-testid="graph-groups"] button')].find((b) =>
    b.textContent?.startsWith(name)
  ) as HTMLButtonElement;

describe('Wissensnetz mit Gruppen, Filtern und Suche', () => {
  it('zeigt Anteil verbunden, Pfeile und die fehlende Seite hohl', async () => {
    await zeige();
    // 4 notes, “Allein” without a connection → 3 of 4 = 75 %.
    expect(container.textContent).toContain('4 entries · 3 connections · 75 % connected');
    expect(knoten()).toBe(3);
    expect(container.querySelectorAll('[data-testid="graph-node-missing"]')).toHaveLength(1);
    expect(container.querySelectorAll('line[marker-end]')).toHaveLength(3);
    expect(container.textContent).toContain('Allein'); // below the network, not in the network
  });

  it('färbt nach oberstem Abschnitt und blendet eine Gruppe per Klick aus', async () => {
    await zeige();
    expect(gruppe('Lernen').textContent).toContain('2');
    // One name per button, not the same hint seven times (walkthrough 2026-11-27).
    expect(gruppe('Lernen').getAttribute('aria-label')).toBe('Show or hide “Lernen” (2)');
    await act(async () => gruppe('Kunden').click());
    expect(gruppe('Kunden').getAttribute('aria-pressed')).toBe('false');
    // “Dach Meier” is gone — and with it the open reference that only it pointed to.
    expect(knoten()).toBe(2);
    expect(container.querySelectorAll('[data-testid="graph-node-missing"]')).toHaveLength(0);
    expect(container.textContent).not.toContain('Allein');
    // Singular: one connection is not “1 connections”.
    expect(container.textContent).toContain('2 entries · 1 connection ·');
  });

  it('Schlagwort-Filter und Suche', async () => {
    await zeige();
    const select = container.querySelector('select') as HTMLSelectElement;
    expect([...select.options].map((o) => o.value)).toEqual(['', 'emotionen']);

    const suche = container.querySelector('input[type="search"]') as HTMLInputElement;
    await act(async () => {
      const setter = Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, 'value')!.set!;
      setter.call(suche, 'goleman');
      suche.dispatchEvent(new Event('input', { bubbles: true }));
    });
    expect(container.querySelector('[data-testid="graph-hits"]')!.textContent).toBe('1 match');
  });
});
