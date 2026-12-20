import { describe, it, expect, vi, beforeAll, afterEach } from 'vitest';
import { createElement, act } from 'react';
import { createRoot, type Root } from 'react-dom/client';
import type { ContextTree, PageElement } from '@morfira/types';
import { QueryClient, QueryClientProvider } from '@tanstack/react-query';

/**
 * The record form adopts the data model's value limits (ADR 0300) as input limits:
 * arrow keys and date pickers stay within the allowed range, a text accepts no more characters.
 * The check itself is done by the server — this is the help while typing.
 */

vi.mock('react-i18next', () => ({
  useTranslation: () => ({ t: (key: string) => key, i18n: { language: 'de' } }),
}));
const postMock = vi.fn(() => Promise.resolve({ data: { recordKey: 'R-1' } }));
const getMock = vi.fn(() =>
  Promise.resolve({
    data: {
      fields: [
        { name: 'fortschritt', label: 'Fortschritt', type: 'number', min: 0, max: 100 },
        { name: 'kuerzel', label: 'Kürzel', type: 'text', maxLength: 3 },
        { name: 'abnahme', label: 'Abnahme', type: 'date', min: '2020-01-01' },
        { name: 'beginn', label: 'Beginn', type: 'datetime', max: '2030-01-01T12:00:00Z' },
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
    config: { collection: 'berichte' },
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

describe('record-form übernimmt die Wertgrenzen', () => {
  it('min/max an Zahl, Datum und Zeitpunkt, maxLength am Text', async () => {
    const vorher = process.env['TZ'];
    process.env['TZ'] = 'Europe/Berlin';
    try {
      const el = await rendere([]);
      const feld = (n: string) => el.querySelector<HTMLInputElement>(`[data-testid="field-${n}"]`)!;
      expect([feld('fortschritt').min, feld('fortschritt').max]).toEqual(['0', '100']);
      expect(feld('kuerzel').maxLength).toBe(3);
      expect(feld('abnahme').min).toBe('2020-01-01');
      // Point in time in the local-time form of datetime-local: 12:00 UTC = 13:00 CET.
      expect(feld('beginn').max).toBe('2030-01-01T13:00');
    } finally {
      if (vorher === undefined) delete process.env['TZ'];
      else process.env['TZ'] = vorher;
    }
  });
});
