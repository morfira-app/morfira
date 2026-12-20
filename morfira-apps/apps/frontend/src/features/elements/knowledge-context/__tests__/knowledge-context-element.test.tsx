import { describe, it, expect, vi, beforeAll, afterEach } from 'vitest';
import { createElement, act } from 'react';
import { createRoot, type Root } from 'react-dom/client';
import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import type { ContextTree, PageElement } from '@morfira/types';

import '../../../../lib/i18n.js';
import en from '../../../../locales/en.json';

/**
 * Knowledge at the place of work (ADR 0349) on the rendered element: groups in the order record →
 * field → table, the hint when no knowledge is set up, and “Notiz anlegen” (create note) with the
 * record from the page context — never with an unresolved token.
 */
const T = en.knowledgeContext;

const getMock = vi.fn();
const postMock = vi.fn();
vi.mock('../../../../lib/api-client.js', async (original) => {
  const mod = await original<typeof import('../../../../lib/api-client.js')>();
  return {
    ...mod,
    api: {
      ...mod.api,
      get: (...a: unknown[]) => getMock(...a),
      post: (...a: unknown[]) => postMock(...a),
    },
  };
});

const { default: KnowledgeContextElement } = await import('../KnowledgeContextElement.js');
const { PageContextProvider } = await import('../../../page-context/PageContextProvider.js');

function kontext(params: Record<string, string>): ContextTree {
  return {
    params,
    page: { PAGE_ID: 1, PAGE_NAME: 'Auftrag', PAGE_SLUG: 'auftrag', elements: {} },
    user: { USERNAME: 't' },
    app: { APP_ID: 1, APP_NAME: 'Dach', APP_SLUG: 'dach' },
    sys: {},
    flow: {},
  } as unknown as ContextTree;
}

const NOTIZEN = {
  configured: true,
  anchor: 'app:dach/auftraege#A-1',
  notes: [
    { id: 'n1', title: 'Nur vormittags', level: 'record', fields: [], visibility: 'shared' },
    { id: 'n2', title: 'Biber', level: 'field', fields: ['dachart'], visibility: 'private' },
    { id: 'n3', title: 'Abrechnung', level: 'table', fields: [], visibility: 'shared' },
  ].map((n) => ({ folder: null, reviewedAt: null, updatedAt: null, ...n })),
};

let container: HTMLDivElement;
let root: Root;
beforeAll(() => {
  (globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;
});
afterEach(() => {
  act(() => root.unmount());
  container.remove();
  getMock.mockReset();
  postMock.mockReset();
});

async function rendere(config: Record<string, unknown>, params: Record<string, string> = {}) {
  const element = {
    id: 9,
    element_type: 'knowledge-context',
    ref_name: null,
    config: { collection: 'auftraege', ...config },
    data_source: null,
  } as unknown as PageElement;
  container = document.createElement('div');
  document.body.appendChild(container);
  root = createRoot(container);
  const client = new QueryClient({ defaultOptions: { queries: { retry: false } } });
  await act(async () =>
    root.render(
      createElement(QueryClientProvider, {
        client,
        children: createElement(PageContextProvider, {
          initialContext: kontext(params),
          children: createElement(KnowledgeContextElement, {
            element,
            initialData: [],
            appId: 1,
            pageId: 1,
          } as never),
        }),
      })
    )
  );
  return container;
}

const warte = (pruefe: () => void) => vi.waitFor(pruefe, { timeout: 5000, interval: 20 });
const knopf = (c: HTMLElement, text: string) =>
  [...c.querySelectorAll('button')].find((b) => b.textContent?.includes(text));

describe('knowledge-context', () => {
  it('fragt mit dem Datensatz aus dem Kontext und zeigt den genauesten zuerst', async () => {
    getMock.mockResolvedValue({ data: NOTIZEN });
    const c = await rendere({ recordKey: '${params.nr}', field: 'dachart' }, { nr: 'A-1' });
    await warte(() => expect(c.textContent).toContain('Abrechnung'));
    expect(getMock.mock.calls[0]![0]).toBe(
      '/api/apps/1/knowledge/context?collection=auftraege&field=dachart&recordKey=A-1'
    );
    const text = c.textContent ?? '';
    expect(text.indexOf(T.groupRecord)).toBeLessThan(text.indexOf(T.groupField));
    expect(text.indexOf(T.groupField)).toBeLessThan(text.indexOf('Abrechnung'));
    expect(text).toContain(T.private);
  });

  it('ein unaufgelöstes Token ist kein Datensatz', async () => {
    getMock.mockResolvedValue({ data: { ...NOTIZEN, notes: [] } });
    const c = await rendere({ recordKey: '${params.nr}' });
    await warte(() => expect(c.textContent).toContain(T.empty));
    expect(getMock.mock.calls[0]![0]).toBe('/api/apps/1/knowledge/context?collection=auftraege');
  });

  it('sagt, wenn für die App kein Wissen eingerichtet ist — ohne Knopf zum Anlegen', async () => {
    getMock.mockResolvedValue({ data: { configured: false, anchor: 'app:dach/auftraege', notes: [] } });
    const c = await rendere({});
    await warte(() => expect(c.textContent).toContain(T.notConfigured));
    expect(knopf(c, T.create)).toBeUndefined();
  });

  it('legt die Notiz am Datensatz an', async () => {
    getMock.mockResolvedValue({ data: { ...NOTIZEN, notes: [] } });
    postMock.mockReturnValue(new Promise(() => {})); // the navigation afterwards is not the topic here
    const c = await rendere({ recordKey: '${params.nr}', field: 'dachart' }, { nr: 'A-1' });
    await warte(() => expect(knopf(c, T.create)).toBeDefined());
    await act(async () => knopf(c, T.create)!.click());
    const input = c.querySelector('input')!;
    await act(async () => {
      const setter = Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, 'value')!.set!;
      setter.call(input, 'Lärmzeiten');
      input.dispatchEvent(new Event('input', { bubbles: true }));
    });
    expect(c.textContent).toContain('app:dach/auftraege#A-1');
    await act(async () => knopf(c, T.createSubmit)!.click());
    // With a record, no field: a note on the record hangs on the record, not on the field.
    expect(postMock).toHaveBeenCalledWith('/api/apps/1/knowledge/context/notes', {
      collection: 'auftraege',
      recordKey: 'A-1',
      title: 'Lärmzeiten',
    });
  });
});
