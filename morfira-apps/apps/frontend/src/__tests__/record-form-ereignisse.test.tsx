import { describe, it, expect, vi, beforeAll, afterEach } from 'vitest';
import { createElement, act, useEffect, type ReactElement } from 'react';
import { createRoot, type Root } from 'react-dom/client';
import type { ContextTree, PageElement } from '@morfira/types';
import { QueryClient, QueryClientProvider } from '@tanstack/react-query';

/**
 * The events of the submit action reach the page.
 *
 * The dialog help describes the pattern “the inner form's submit action emits the `closeEvent`
 * via an `emit_event` step” — but the form called its action directly and threw away the
 * events of the response. No edit window closed after saving, neither in the
 * Knowledge app nor in the Core Console; the user saw an open form and did not know whether
 * it had been saved.
 */

vi.mock('react-i18next', () => ({
  useTranslation: () => ({ t: (key: string) => key, i18n: { language: 'de' } }),
}));
const postMock = vi.fn();
vi.mock('../lib/api-client.js', () => ({
  api: { post: postMock, get: vi.fn() },
  // The form translates errors via `apiErrorLine`, which checks against this class.
  ApiClientError: class ApiClientError extends Error {},
}));

const { default: RecordFormElement } =
  await import('../features/elements/record-form/RecordFormElement.js');
const { PageContextProvider } = await import('../features/page-context/PageContextProvider.js');
const { usePageContext } = await import('../features/page-context/use-page-context.js');
const { ReloadContext } = await import('../features/page-viewer/reload-context.js');

const kontext = {
  params: {},
  page: { PAGE_ID: 1, PAGE_NAME: 'Test', PAGE_SLUG: 'test', elements: {} },
  user: { USERNAME: 'tester', DISPLAY_NAME: 'Tester', USER_ID: '1' },
  app: { APP_ID: 1, APP_NAME: 'Test' },
  sys: {},
  flow: {},
} as unknown as ContextTree;

const gehoert: string[] = [];
/** Listens on the bus — like a dialog waiting for its `closeEvent`. */
function Lauscher() {
  const ctx = usePageContext();
  useEffect(() => ctx.bus.on('custom', (evt) => void gehoert.push(evt.name)), [ctx.bus]);
  return null;
}

let container: HTMLDivElement;
let root: Root;
beforeAll(() => {
  (globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;
});
afterEach(() => {
  act(() => root.unmount());
  container.remove();
  gehoert.length = 0;
});

function rendere(): HTMLDivElement {
  const element = {
    id: 5,
    app_id: 1,
    page_id: 1,
    element_type: 'record-form',
    ref_name: 'form',
    config: { fields: [{ name: 'title', label: 'Titel', type: 'text' }], submitActionId: 42 },
    data_source: null,
    sort_order: 1,
    is_active: true,
  } as unknown as PageElement;
  const client = new QueryClient({ defaultOptions: { queries: { retry: false } } });
  const tree: ReactElement = createElement(QueryClientProvider, {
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
        children: [
          createElement(Lauscher, { key: 'l' }),
          createElement(RecordFormElement, {
            key: 'f',
            element,
            initialData: [],
            appId: 1,
            pageId: 1,
          }),
        ],
      }),
    }),
  });
  container = document.createElement('div');
  document.body.appendChild(container);
  root = createRoot(container);
  act(() => root.render(tree));
  return container;
}

async function absenden(c: HTMLDivElement): Promise<void> {
  const knopf = c.querySelector('[data-testid="record-submit"]') as HTMLButtonElement;
  await act(async () => {
    knopf.click();
    await new Promise((r) => setTimeout(r, 0));
  });
}

describe('record-form: Ereignisse der Absende-Aktion', () => {
  it('gibt den closeEvent der Aktion an die Seite weiter', async () => {
    postMock.mockResolvedValue({
      data: { status: 'success', events: [{ eventName: 'notiz-gespeichert' }] },
    });
    await absenden(rendere());
    expect(gehoert).toContain('notiz-gespeichert');
  });

  it('schweigt, wenn die Aktion scheitert — ein offenes Formular zeigt dann den Fehler', async () => {
    postMock.mockResolvedValue({
      data: { status: 'error', error: 'HTTP 403', events: [{ eventName: 'notiz-gespeichert' }] },
    });
    await absenden(rendere());
    expect(gehoert).not.toContain('notiz-gespeichert');
  });
});

describe('record-form: Absende-Knopf in Fingergröße', () => {
  // “Blick” found it on the tablet at 143 × 36 px (care run 906 on the defect list) — the form has
  // no size option, so the button carries the dimensions of the card buttons itself (ADR 0390).
  it('ist mindestens 44 px hoch', () => {
    const knopf = rendere().querySelector('[data-testid="record-submit"]') as HTMLButtonElement;
    expect(knopf.className).toContain('min-h-11');
  });
});

describe('record-form: automatische Prüfung der Barrierefreiheit (ADR 0622)', () => {
  it('das Formular hat keine automatisch erkennbaren Barrieren', async () => {
    const { a11yFindings } = await import('./a11y-pruefung.js');
    expect(await a11yFindings(rendere())).toEqual([]);
  });
});
