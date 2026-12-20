import { describe, it, expect, vi, beforeAll, afterEach } from 'vitest';
import { createElement, act } from 'react';
import { createRoot, type Root } from 'react-dom/client';
import type { ContextTree, PageElement } from '@morfira/types';
import { QueryClient, QueryClientProvider } from '@tanstack/react-query';

/**
 * ADR 0272 (roofer demo D6): A form that takes its values from the clicked dialog row
 * (`prefillFromDialog`) created a **new** record on saving — the row's key did not
 * travel along. Now it edits exactly this row.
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
const { DialogPrefillContext } = await import('../features/elements/dialog-prefill-context.js');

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

async function rendere(payload: Record<string, unknown> | null): Promise<HTMLDivElement> {
  const element = {
    id: 5,
    app_id: 1,
    page_id: 1,
    element_type: 'record-form',
    ref_name: 'form',
    config: { collection: 'rechnungen', prefillFromDialog: true },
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
            children: createElement(DialogPrefillContext.Provider, {
              value: { payload },
              children: createElement(RecordFormElement, {
                element,
                initialData: [],
                appId: 1,
                pageId: 1,
              }),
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

function gesendet(): { recordKey?: string; data: Record<string, unknown> } {
  return (
    postMock.mock.calls[0] as unknown as [
      string,
      { recordKey?: string; data: Record<string, unknown> },
    ]
  )[1];
}

describe('record-form mit Vorbelegung aus der Dialog-Zeile', () => {
  it('bearbeitet die angeklickte Zeile statt eine neue anzulegen', async () => {
    const el = await rendere({ record_key: 'R-7', nummer: 'R-7', titel: 'Alt' });
    const submit = [...el.querySelectorAll('button')].at(-1)!;
    await act(async () => submit.click());
    expect(postMock).toHaveBeenCalled();
    expect(gesendet().recordKey).toBe('R-7');
    expect(gesendet().data['titel']).toBe('Alt');
  });

  it('legt ohne Dialog-Zeile weiterhin neu an', async () => {
    const el = await rendere(null);
    const submit = [...el.querySelectorAll('button')].at(-1)!;
    await act(async () => submit.click());
    expect(postMock).toHaveBeenCalled();
    expect(gesendet()).not.toHaveProperty('recordKey');
  });
});
