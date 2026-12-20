import { describe, it, expect, vi, beforeAll, afterEach } from 'vitest';
import { createElement, act } from 'react';
import { createRoot, type Root } from 'react-dom/client';
import type { ContextTree, PageElement } from '@morfira/types';
import { QueryClient, QueryClientProvider } from '@tanstack/react-query';

/**
 * Every label belongs to its field (`htmlFor` ↔ `id`): A screen reader names the field by its
 * name, a click on the label puts the cursor into it. Until 2026-10 label
 * and field only stood next to each other — noticed in the walkthrough for Knowledge expansion M5 (ADR 0345).
 */

vi.mock('react-i18next', () => ({
  useTranslation: () => ({ t: (key: string) => key, i18n: { language: 'de' } }),
}));
const postMock = vi.fn(() => Promise.resolve({ data: { recordKey: 'R-1' } }));
const getMock = vi.fn(() =>
  Promise.resolve({
    data: {
      fields: [
        { name: 'titel', label: 'Titel', type: 'text' },
        { name: 'menge', label: 'Menge', type: 'number' },
        { name: 'notiz', label: 'Notiz', type: 'textarea' },
        { name: 'art', label: 'Art', type: 'select', options: ['a', 'b'] },
        { name: 'erledigt', label: 'Erledigt', type: 'boolean' },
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

describe('record-form verknüpft Beschriftung und Feld', () => {
  it('jedes Feld ist über seine Beschriftung erreichbar', async () => {
    const el = await rendere([]);
    for (const name of ['Titel', 'Menge', 'Notiz', 'Art', 'Erledigt']) {
      const label = [...el.querySelectorAll('label')].find((l) =>
        (l.textContent ?? '').startsWith(name)
      );
      expect(label, name).toBeTruthy();
      // `control` is the field the label points to — via `htmlFor` or by enclosing it.
      const control = (label as HTMLLabelElement).control;
      expect(control, `${name} hat kein Feld`).toBeTruthy();
      expect(control?.getAttribute('data-testid') ?? control?.tagName).toMatch(
        /field-|SELECT|INPUT/
      );
    }
    // Two fields, two identifiers — otherwise every label would point to the first.
    const ids = [...el.querySelectorAll('input[id], textarea[id], select[id]')].map((e) => e.id);
    expect(new Set(ids).size).toBe(ids.length);
  });
});
