import { describe, it, expect, vi, beforeAll, beforeEach, afterEach } from 'vitest';
import { createElement, act, type ReactElement } from 'react';
import { createRoot, type Root } from 'react-dom/client';
import type { ContextTree, PageElement } from '@morfira/types';
import { QueryClient, QueryClientProvider } from '@tanstack/react-query';

/**
 * A page for reading only (ADR 0335) in the browser: The page load delivers the elements in their
 * read configuration, and the context carries `page.NUR_LESEN`. The form then shows its fields
 * locked and without saving; a server action does not even start.
 */

vi.mock('react-i18next', () => ({
  useTranslation: () => ({ t: (key: string) => key, i18n: { language: 'de' } }),
}));
const postMock = vi.fn();
vi.mock('../lib/api-client.js', () => ({
  api: { post: postMock, get: vi.fn(), delete: vi.fn() },
  ApiClientError: class ApiClientError extends Error {},
}));

const { lesendeKonfig } = await import('@morfira/builder-shared');
const { default: RecordFormElement } =
  await import('../features/elements/record-form/RecordFormElement.js');
const { PageContextProvider } = await import('../features/page-context/PageContextProvider.js');
const { ReloadContext } = await import('../features/page-viewer/reload-context.js');
const { createPageContextState } = await import('../features/page-context/page-context-state.js');
const { runElementServerActionDetailed } = await import('../features/elements/element-action.js');

const kontext = (nurLesen: boolean) =>
  ({
    params: {},
    page: {
      PAGE_ID: 1,
      PAGE_NAME: 'Einsatzplanung',
      PAGE_SLUG: 'einsatzplanung',
      elements: {},
      ...(nurLesen ? { NUR_LESEN: true } : {}),
    },
    user: { USERNAME: 'geselle', DISPLAY_NAME: 'Geselle', USER_ID: '1' },
    app: { APP_ID: 1, APP_NAME: 'Dach' },
    sys: {},
    flow: {},
  }) as unknown as ContextTree;

let container: HTMLDivElement;
let root: Root;
beforeAll(() => {
  (globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;
});
beforeEach(() => postMock.mockReset());
afterEach(() => {
  if (root) act(() => root.unmount());
  container?.remove();
});

function rendereFormular(config: Record<string, unknown>): HTMLDivElement {
  const element = {
    id: 5,
    app_id: 1,
    page_id: 1,
    element_type: 'record-form',
    ref_name: 'auftrag',
    config,
    data_source: null,
    sort_order: 1,
    is_active: true,
  } as unknown as PageElement;
  const client = new QueryClient({ defaultOptions: { queries: { retry: false } } });
  const tree: ReactElement = createElement(QueryClientProvider, {
    client,
    children: createElement(PageContextProvider, {
      initialContext: kontext(true),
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
          initialData: [],
          appId: 1,
          pageId: 1,
        }),
      }),
    }),
  });
  container = document.createElement('div');
  document.body.appendChild(container);
  root = createRoot(container);
  act(() => root.render(tree));
  return container;
}

describe('Formular auf einer Seite nur zum Lesen', () => {
  const auftrag = {
    collection: 'auftraege',
    allowDelete: true,
    fields: [{ name: 'titel', label: 'Titel', type: 'text' }],
  };

  it('Felder gesperrt, kein Speichern, kein Löschen — dafür der Hinweis', () => {
    const c = rendereFormular(lesendeKonfig('record-form', auftrag));
    expect(c.querySelector('[data-testid="record-submit"]')).toBeNull();
    expect(c.querySelector('[data-testid="record-readonly"]')?.textContent).toBe(
      'recordForm.readOnly'
    );
    expect((c.querySelector('input') as HTMLInputElement).disabled).toBe(true);
  });

  it('Gegenprobe: dieselbe Konfiguration ohne Lese-Form speichert', () => {
    const c = rendereFormular(auftrag);
    expect(c.querySelector('[data-testid="record-submit"]')).not.toBeNull();
    expect((c.querySelector('input') as HTMLInputElement).disabled).toBe(false);
  });
});

describe('Server-Aktion auf einer Seite nur zum Lesen', () => {
  it('startet nicht — der Browser fragt den Server gar nicht erst', async () => {
    const ctx = createPageContextState(structuredClone(kontext(true)));
    const ausgang = await runElementServerActionDetailed(7, { ctx, navigate: vi.fn() });
    expect(ausgang.ok).toBe(false);
    expect(postMock).not.toHaveBeenCalled();
  });

  it('Gegenprobe: auf einer Seite mit Schreibrecht läuft sie', async () => {
    postMock.mockResolvedValue({ data: { runId: 1, status: 'success', vars: {}, events: [] } });
    const ctx = createPageContextState(structuredClone(kontext(false)));
    await runElementServerActionDetailed(7, { ctx, navigate: vi.fn() });
    expect(postMock).toHaveBeenCalledWith('/api/apps/1/actions/7/run', expect.anything());
  });
});
