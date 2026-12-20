import { describe, it, expect, vi, beforeAll, afterEach } from 'vitest';
import { createElement, act, type ComponentType } from 'react';
import { createRoot, type Root } from 'react-dom/client';
import type { ContextTree, PageElement } from '@morfira/types';
import type { ElementProps } from '../features/elements/registry.js';

/**
 * The label of an input element belongs to its field (`htmlFor` ↔ `id`): a
 * screen reader names the field, a click on the label puts the cursor into it,
 * and a browser test finds it via `getByLabel`. Until 2026-10 label and field stood only
 * next to each other — noticed in the walkthrough for Knowledge expansion M5 (ADR 0345). Every
 * element with exactly one field is checked; switch, file, period and transfer list have forms of their own.
 */

vi.mock('react-i18next', () => ({
  useTranslation: () => ({ t: (key: string) => key, i18n: { language: 'de' } }),
}));
vi.mock('@tanstack/react-query', () => ({
  useQuery: () => ({ data: undefined }),
}));
vi.mock('../lib/api-client.js', () => ({ api: { post: vi.fn(), get: vi.fn() } }));

const element = (type: string): PageElement =>
  ({
    id: 7,
    app_id: 1,
    page_id: 1,
    element_type: type,
    ref_name: 'feld',
    config: { label: 'Beschriftung', staticData: [{ label: 'A', value: 'a' }] },
    data_source: null,
    sort_order: 1,
    is_active: true,
  }) as unknown as PageElement;

const ELEMENTE: Array<[string, string]> = [
  ['text-input', 'TextInputElement'],
  ['number-input', 'NumberInputElement'],
  ['date-picker', 'DatePickerElement'],
  ['dropdown', 'DropdownElement'],
  ['multi-select', 'MultiSelectElement'],
];

let container: HTMLDivElement | undefined;
let root: Root | undefined;
beforeAll(() => {
  (globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;
});
afterEach(() => {
  if (root) act(() => root!.unmount());
  container?.remove();
  root = undefined;
});

describe('Eingabe-Elemente verknüpfen Beschriftung und Feld', () => {
  it.each(ELEMENTE)('%s', async (type, datei) => {
    const mod = (await import(`../features/elements/input/${datei}.tsx`)) as {
      default: ComponentType<ElementProps>;
    };
    const { PageContextProvider } = await import('../features/page-context/PageContextProvider.js');
    const { ReloadContext } = await import('../features/page-viewer/reload-context.js');
    container = document.createElement('div');
    document.body.appendChild(container);
    root = createRoot(container);
    await act(async () => {
      root!.render(
        createElement(PageContextProvider, {
          initialContext: {
            params: {},
            page: { PAGE_ID: 1, PAGE_NAME: 'T', PAGE_SLUG: 't', elements: {} },
            user: {},
            app: { APP_ID: 1 },
            sys: {},
            flow: {},
          } as unknown as ContextTree,
          children: createElement(ReloadContext.Provider, {
            value: {
              liveData: {},
              reloadingIds: new Set<number>(),
              elementErrors: {},
              triggerReload: vi.fn(),
              triggerReloadMany: vi.fn(),
              reloadAll: vi.fn(),
            },
            children: createElement(mod.default, {
              element: element(type),
              initialData: [],
              appId: 1,
              pageId: 1,
            } as unknown as ElementProps),
          }),
        })
      );
    });
    const label = container.querySelector('label');
    expect(label?.textContent).toContain('Beschriftung');
    const control = (label as HTMLLabelElement).control;
    expect(control, 'die Beschriftung zeigt auf kein Feld').toBeTruthy();
    expect(['INPUT', 'SELECT']).toContain(control?.tagName);
  });
});
