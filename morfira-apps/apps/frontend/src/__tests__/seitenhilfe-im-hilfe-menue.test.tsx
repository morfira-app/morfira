import { describe, it, expect, vi, beforeAll, beforeEach, afterEach } from 'vitest';
import { createElement, act, type ReactNode } from 'react';
import { createRoot, type Root } from 'react-dom/client';
import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import type { ApiPageResponse } from '@morfira/types';

/**
 * The end-user help of a page is in the header's Help menu (ADR 0364).
 *
 * Before, the `PageRenderer` showed a “?” in a header row of its own — it also appeared without a
 * heading and was then a row without content. Now the renderer reports the help to the
 * shell; checked on the real `PageRenderer`: who reports (only with `announceHelp`, not the
 * editor preview), what is reported (only set text), and that the page itself no longer builds a row
 * for it.
 */

vi.mock('react-i18next', () => ({
  useTranslation: () => ({ t: (key: string) => key, i18n: { language: 'de' } }),
}));

const getMock = vi.fn();
vi.mock('../lib/api-client.js', () => ({
  ApiClientError: class ApiClientError extends Error {
    requestId?: string;
  },
  api: {
    get: (...args: unknown[]) => getMock(...args),
    post: vi.fn(),
  },
}));

const { PageRenderer } = await import('../features/page-viewer/PageRenderer.js');
const { usePageHelpStore, pageHelpOf } = await import('../stores/page-help-store.js');

function antwort(meta: Record<string, unknown>): ApiPageResponse {
  return {
    page: { id: 7, slug: 'start', meta: { title: 'Bestellungen', ...meta } as never },
    elements: [],
    layout: { version: 3, gridCols: 12, rowHeight: 40, gap: 8, items: [] },
    contextSnapshot: {
      sys: { LOCALE: 'de' },
      user: { USERNAME: 'betrachter', ROLES: [], IS_ADMIN: false },
      app: { APP_ID: 1, APP_NAME: 'Test' },
      page: { PAGE_ID: 7, PAGE_NAME: 'Start', PAGE_SLUG: 'start', elements: {} },
      params: {},
      flow: {},
    } as never,
    initialData: {},
  };
}

let container: HTMLDivElement;
let root: Root;
let queryClient: QueryClient;

function Huelle({ children }: { children: ReactNode }) {
  return createElement(QueryClientProvider, { client: queryClient }, children);
}

async function ruhen() {
  for (let i = 0; i < 20; i++) await act(async () => new Promise((r) => setTimeout(r, 5)));
}

async function seiteRendern(meta: Record<string, unknown>, announceHelp: boolean) {
  getMock.mockImplementation((pfad: string) =>
    pfad.includes('/pages/start')
      ? Promise.resolve({ data: antwort(meta) })
      : Promise.resolve({ data: [] })
  );
  await act(async () => {
    root.render(
      createElement(
        Huelle,
        null,
        createElement(PageRenderer, { appId: 1, pageSlug: 'start', announceHelp })
      )
    );
  });
  await ruhen();
}

beforeAll(() => {
  (globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;
});

beforeEach(() => {
  queryClient = new QueryClient({ defaultOptions: { queries: { retry: false } } });
  container = document.createElement('div');
  document.body.appendChild(container);
  root = createRoot(container);
  usePageHelpStore.setState({ help: null, open: false });
});

afterEach(() => {
  act(() => root.unmount());
  container.remove();
  getMock.mockReset();
});

describe('Seiten-Hilfe im Hilfe-Menü (ADR 0364)', () => {
  it('meldet die Hilfe der angezeigten Seite an die Kopfzeile', async () => {
    await seiteRendern({ help: '## Zweck\n\nHier erfassen Sie Bestellungen.' }, true);
    expect(usePageHelpStore.getState().help).toEqual({
      content: '## Zweck\n\nHier erfassen Sie Bestellungen.',
      pageTitle: 'Bestellungen',
    });
  });

  it('baut auf der Seite keine Zeile mehr dafür — ohne Überschrift steht nichts über dem Raster', async () => {
    await seiteRendern({ help: 'Text' }, true);
    expect(container.querySelector('[data-testid="page-help-button"]')).toBeNull();
    expect(container.querySelector('h1')).toBeNull();
  });

  it('die Überschrift bleibt, wo sie eingeschaltet ist', async () => {
    await seiteRendern({ help: 'Text', heading: 'Alle Bestellungen' }, true);
    expect(container.querySelector('h1')?.textContent).toBe('Alle Bestellungen');
    expect(usePageHelpStore.getState().help?.pageTitle).toBe('Alle Bestellungen');
  });

  it('meldet nichts ohne Hilfetext — kein Menüeintrag, der leer aufgeht', async () => {
    await seiteRendern({ help: '   \n ' }, true);
    expect(usePageHelpStore.getState().help).toBeNull();
  });

  it('die Editor-Vorschau meldet nicht (ohne announceHelp)', async () => {
    await seiteRendern({ help: 'Entwurf' }, false);
    expect(usePageHelpStore.getState().help).toBeNull();
  });

  it('verlässt man die Seite, verschwindet ihre Hilfe aus der Kopfzeile', async () => {
    await seiteRendern({ help: 'Text' }, true);
    expect(usePageHelpStore.getState().help).not.toBeNull();
    act(() => root.unmount());
    expect(usePageHelpStore.getState().help).toBeNull();
    root = createRoot(container);
  });
});

describe('page-help-store', () => {
  it('pageHelpOf: Titel aus Überschrift, sonst aus dem Seitentitel', () => {
    expect(pageHelpOf({ help: 'x', title: 'T' })).toEqual({ content: 'x', pageTitle: 'T' });
    expect(pageHelpOf({ help: 'x', title: 'T', heading: 'H' })?.pageTitle).toBe('H');
    expect(pageHelpOf({ title: 'T' })).toBeNull();
  });

  it('ein Wechsel der Hilfe schließt den Dialog, ohne Hilfe geht er nicht auf', () => {
    const { setHelp, setOpen } = usePageHelpStore.getState();
    setOpen(true);
    expect(usePageHelpStore.getState().open).toBe(false);
    setHelp({ content: 'a', pageTitle: 'A' });
    setOpen(true);
    expect(usePageHelpStore.getState().open).toBe(true);
    setHelp({ content: 'b', pageTitle: 'B' });
    expect(usePageHelpStore.getState().open).toBe(false);
  });
});
