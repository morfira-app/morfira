import { describe, it, expect, vi, beforeAll, afterEach } from 'vitest';
import { createElement, act } from 'react';
import { createRoot, type Root } from 'react-dom/client';
import type { ContextTree, PageElement } from '@morfira/types';
import { QueryClient, QueryClientProvider } from '@tanstack/react-query';

/**
 * The record form and auto values (ADR 0259): When **creating**, there is no input field for an
 * automatically assigned number — otherwise it would be a required entry that nobody has to make,
 * and the form would refuse to submit. When **editing**, it is there like any field.
 */

vi.mock('react-i18next', () => ({
  useTranslation: () => ({ t: (key: string) => key, i18n: { language: 'de' } }),
}));
const postMock = vi.fn(() => Promise.resolve({ data: { recordKey: 'R-1' } }));
const getMock = vi.fn(() =>
  Promise.resolve({
    data: {
      fields: [
        { name: 'nummer', label: 'Nr', type: 'text', required: true, auto: { kind: 'sequence' } },
        { name: 'titel', label: 'Titel', type: 'text' },
      ],
    },
  })
);
vi.mock('../lib/api-client.js', () => ({ api: { post: postMock, get: getMock } }));

const { default: RecordFormElement } =
  await import('../features/elements/record-form/RecordFormElement.js');
const { PageContextProvider } = await import('../features/page-context/PageContextProvider.js');
const { ReloadContext } = await import('../features/page-viewer/reload-context.js');

const kontext = {
  params: {},
  page: { PAGE_ID: 1, PAGE_NAME: 'Test', PAGE_SLUG: 'test', elements: {} },
  user: { USERNAME: 'tester', DISPLAY_NAME: 'Tester', USER_ID: '1' },
  app: { APP_ID: 1, APP_NAME: 'Test' },
  sys: {},
  flow: {},
} as unknown as ContextTree;

let container: HTMLDivElement;
let root: Root;
beforeAll(() => {
  (globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;
});
afterEach(() => {
  act(() => root.unmount());
  container.remove();
  postMock.mockClear();
});

async function rendere(initialData: unknown[]): Promise<HTMLDivElement> {
  const element = {
    id: 5,
    app_id: 1,
    page_id: 1,
    element_type: 'record-form',
    ref_name: 'form',
    config: { collection: 'rechnungen' },
    data_source: null,
    sort_order: 1,
    is_active: true,
  } as unknown as PageElement;
  const client = new QueryClient({ defaultOptions: { queries: { retry: false } } });
  container = document.createElement('div');
  document.body.appendChild(container);
  root = createRoot(container);
  await act(async () => {
    root.render(
      createElement(QueryClientProvider, {
        client,
        children: createElement(PageContextProvider, {
          initialContext: kontext,
          children: createElement(ReloadContext.Provider, {
            value: {
              liveData: {},
              reloadingIds: new Set<number>(),
              elementErrors: {},
              triggerReload: vi.fn(),
              triggerReloadMany: vi.fn(),
              reloadAll: vi.fn(),
            },
            children: createElement(RecordFormElement, {
              element,
              initialData,
              appId: 1,
              pageId: 1,
            }),
          }),
        }),
      })
    );
  });
  await act(async () => {
    await new Promise((r) => setTimeout(r, 0));
  });
  return container;
}

describe('record-form mit Auto-Wert', () => {
  it('zeigt beim Anlegen kein Feld für die Nummer und schickt keine mit', async () => {
    const el = await rendere([]);
    expect(el.textContent).toContain('Titel');
    expect(el.textContent).not.toContain('Nr');
    const submit = [...el.querySelectorAll('button')].at(-1)!;
    await act(async () => submit.click());
    expect(postMock).toHaveBeenCalled();
    const body = (
      postMock.mock.calls[0] as unknown as [string, { data: Record<string, unknown> }]
    )[1];
    expect(body.data).not.toHaveProperty('nummer');
  });

  it('zeigt sie beim Bearbeiten wie jedes Feld', async () => {
    const el = await rendere([{ record_key: 'R-1', nummer: 'R-1', titel: 'Alt' }]);
    expect(el.textContent).toContain('Nr');
  });
});
