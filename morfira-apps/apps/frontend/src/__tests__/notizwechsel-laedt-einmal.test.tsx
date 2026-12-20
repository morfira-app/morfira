import { describe, it, expect, vi, beforeAll, beforeEach, afterEach } from 'vitest';
import { createElement, act, type ReactNode } from 'react';
import { createRoot, type Root } from 'react-dom/client';
import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import type { ApiPageResponse, ContextTree, PageElement } from '@morfira/types';

/**
 * Switching notes on a page with deferred sources.
 *
 * Measured on a production instance (2026-11-02): A long note only opened after 20 s. Two
 * causes on the apps side, both reproduced here with the structure of the notes page — editor,
 * backlinks and “Verwandt” (related) as `api` sources on `${params.note_id}`:
 *
 * 1. All deferred sources went into **one** `/resolve`; it answered with the slowest one.
 *    The editor waited for “Verwandt”.
 * 2. A switch loaded every `api` source **twice**: via the parameter effect (ADR 0135) and via
 *    the reload of the new page response (ADR 0097).
 */

vi.mock('react-i18next', () => ({
  useTranslation: () => ({ t: (key: string) => key, i18n: { language: 'de' } }),
}));

const getMock = vi.fn();
const postMock = vi.fn();
vi.mock('../lib/api-client.js', () => ({
  ApiClientError: class ApiClientError extends Error {
    requestId?: string;
  },
  api: {
    get: (...args: unknown[]) => getMock(...args),
    post: (...args: unknown[]) => postMock(...args),
  },
}));

const { PageRenderer } = await import('../features/page-viewer/PageRenderer.js');
const { registerElement } = await import('../features/elements/registry.js');
const { useAuthStore } = await import('../stores/auth-store.js');
const { useInspectStore } = await import('../stores/inspect-store.js');

const el = (id: number, ref_name: string, data_source: Record<string, unknown>): PageElement =>
  ({
    id,
    app_id: 1,
    page_id: 7,
    element_type: 'probe-zeilen',
    ref_name,
    config: {},
    data_source,
    sort_order: id,
    is_active: true,
  }) as unknown as PageElement;

const notiz = (pfad: string) => ({
  type: 'api',
  endpoint: `/api/v1/notes/\${params.note_id}${pfad}`,
  httpConnectorId: 7,
});

const ELEMENTE: PageElement[] = [
  el(1, 'editor', notiz('')),
  el(2, 'rueckverweise', notiz('/backlinks')),
  el(3, 'verwandt', notiz('/link-suggestions')),
  // A local source on the same parameter — runs along with the page load, not deferred.
  el(4, 'protokoll', { type: 'sql', query: 'SELECT 1 WHERE n = ${params.note_id}' }),
];

const KONTEXT = {
  sys: { LOCALE: 'de' },
  user: { USERNAME: 'anna', ROLES: [], IS_ADMIN: false },
  app: { APP_ID: 1, APP_NAME: 'Wissen' },
  page: { PAGE_ID: 7, PAGE_NAME: 'Notizen', PAGE_SLUG: 'notizen', elements: {} },
  params: {},
  flow: {},
} as unknown as ContextTree;

/** The page response carries the parameters in the context — as the server sends them. */
const antwort = (noteId: string | null): ApiPageResponse => ({
  page: { id: 7, slug: 'notizen', meta: { title: 'Notizen' } as never },
  elements: ELEMENTE,
  layout: {
    version: 3,
    gridCols: 12,
    rowHeight: 40,
    gap: 8,
    items: ELEMENTE.map((e, i) => ({ elementId: e.id, x: 0, y: i, w: 12, h: 1 })),
  },
  contextSnapshot: noteId ? { ...KONTEXT, params: { note_id: noteId } } : KONTEXT,
  initialData: { 4: [{ n: 1 }] },
  deferredElementIds: [1, 2, 3],
});

/** Shows the number of rows — that is how to see whether the data has arrived yet. */
function ProbeZeilen({ element, initialData }: { element: PageElement; initialData: unknown[] }) {
  return createElement('div', { 'data-zeilen': element.ref_name }, String(initialData.length));
}

let container: HTMLDivElement;
let root: Root;
let queryClient: QueryClient;
/** “Verwandt” (related) only answers when the test says so — like the 14 s source on the instance. */
let verwandtFreigeben: () => void = () => {};

function Huelle({ children }: { children: ReactNode }) {
  return createElement(QueryClientProvider, { client: queryClient }, children);
}

const zeilen = (ref: string) => container.querySelector(`[data-zeilen="${ref}"]`)?.textContent;

const geladeneElemente = () =>
  postMock.mock.calls
    .filter(([pfad]) => String(pfad).includes('/resolve'))
    .flatMap(([, body]) => (body as { elementIds: number[] }).elementIds)
    .sort((a, b) => a - b);

async function takte(n: number) {
  for (let i = 0; i < n; i++) await act(async () => new Promise((r) => setTimeout(r, 5)));
}

function rendern(params: Record<string, string>) {
  return act(async () => {
    root.render(
      createElement(
        Huelle,
        null,
        createElement(PageRenderer, { appId: 1, pageSlug: 'notizen', params })
      )
    );
  });
}

beforeAll(() => {
  (globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;
  registerElement({
    type: 'probe-zeilen',
    component: ProbeZeilen as never,
    label: 'Probe',
    category: 'data',
    defaultConfig: {},
    configScope: 'element.probe',
  });
});

/** `true`: every note gets the same response (structural sharing keeps the object). */
let gleicheAntwort = false;

beforeEach(() => {
  getMock.mockReset();
  postMock.mockReset();
  gleicheAntwort = false;
  getMock.mockImplementation((pfad: string) => {
    if (!pfad.includes('/pages/notizen')) return Promise.resolve({ data: [] });
    const noteId = gleicheAntwort ? null : new URL(pfad, 'http://x').searchParams.get('note_id');
    return Promise.resolve({ data: antwort(noteId) });
  });
  postMock.mockImplementation((_pfad: string, body: { elementIds: number[] }) => {
    const data: Record<number, unknown[]> = {};
    for (const id of body.elementIds) data[id] = [{ id }, { id }];
    if (!body.elementIds.includes(3)) return Promise.resolve({ data });
    return new Promise((resolve) => {
      verwandtFreigeben = () => resolve({ data });
    });
  });
  container = document.createElement('div');
  document.body.appendChild(container);
  root = createRoot(container);
  queryClient = new QueryClient({ defaultOptions: { queries: { retry: false } } });
  useAuthStore.setState({ user: { username: 'anna', isAdmin: false } as never });
  useInspectStore.setState({ enabled: false });
});

afterEach(() => {
  verwandtFreigeben();
  act(() => root.unmount());
  container.remove();
  useAuthStore.setState({ user: null });
});

describe('Notizwechsel: eine langsame Quelle hält die anderen nicht auf (N2)', () => {
  it('der Editor zeigt seine Notiz, während „Verwandt" noch rechnet', async () => {
    await rendern({ note_id: 'a' });
    await takte(20);

    expect(zeilen('editor')).toBe('2');
    expect(zeilen('rueckverweise')).toBe('2');
    // “Verwandt” still shows as a loading surface — the cell has no row probe.
    expect(zeilen('verwandt')).toBeUndefined();

    await act(async () => verwandtFreigeben());
    await takte(5);
    expect(zeilen('verwandt')).toBe('2');
  }, 15_000);
});

async function wechseln() {
  await rendern({ note_id: 'a' });
  await takte(20);
  await act(async () => verwandtFreigeben());
  await takte(5);
  postMock.mockClear();

  await rendern({ note_id: 'b' });
  await takte(20);
  await act(async () => verwandtFreigeben());
  await takte(5);
}

describe('Notizwechsel: jede Quelle genau einmal (N3)', () => {
  it('ein neuer Parameter lädt die aufgeschobenen Quellen nur über die neue Seiten-Antwort', async () => {
    await wechseln();
    // Editor, backlinks, related once each; the local source is refreshed by the parameter effect.
    expect(geladeneElemente()).toEqual([1, 2, 3, 4]);
  }, 15_000);

  it('auch wenn die neue Seiten-Antwort der alten aufs Byte gleicht', async () => {
    // Then React Query keeps the response object — a reload that depended only on its identity
    // would not run, and the editor would keep showing the previous note.
    gleicheAntwort = true;
    await wechseln();
    expect(geladeneElemente()).toEqual([1, 2, 3, 4]);
  }, 15_000);
});
