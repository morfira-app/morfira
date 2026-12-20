import { describe, it, expect, vi, beforeAll, beforeEach, afterEach } from 'vitest';
import { createElement, act, type ReactNode } from 'react';
import { createRoot, type Root } from 'react-dom/client';
import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import type { ApiPageResponse, ContextTree, PageElement } from '@morfira/types';

/**
 * The viewer tolerates the client view (ADR 0175).
 *
 * Non-admins no longer get the data sources raw but as `clientDataSourceView` —
 * type, dependencies, for `record` the table, for `sse` the path. This is the riskiest cut
 * of the finding: if the viewer reads more anywhere, an element breaks **silently** (does not reload, shows
 * “keine Quelle” (no source), publishes nothing). It is therefore checked twice:
 *
 * 1. **Contract** — every derivation that the runtime renderer draws from `data_source` is the same
 *    for the full source and for the client view, across the element types that exist on the
 *    instance (table with sql/api/record/sse, chart, select with an options source,
 *    form, container child, static source).
 * 2. **Runtime** — the same `PageRenderer`, once with the admin response, once with the
 *    viewer response: reloading the deferred sources, the dependency graph after an
 *    input, a parameter change, the select's options and the container child must make
 *    the **same** requests and show the same.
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

const { clientDataSourceView, clientElementConfig, clientAppScope } =
  await import('@morfira/builder-shared');
const { collectDataSourceParams, collectDataSourceRefs } =
  await import('../features/page-viewer/collect-token-refs.js');
const { buildDependencyGraph, getAffectedRefNames } =
  await import('../features/page-viewer/dependency-graph.js');
const { shouldPublishRows } = await import('../features/page-viewer/publish-rows.js');
const { hasDataSource, emptyReason } = await import('../features/elements/EmptyState.js');
const { PageRenderer } = await import('../features/page-viewer/PageRenderer.js');
const { registerElement } = await import('../features/elements/registry.js');
const { usePageContext } = await import('../features/page-context/use-page-context.js');
const { useReloadContext } = await import('../features/page-viewer/reload-context.js');
const { useAuthStore } = await import('../stores/auth-store.js');
const { useInspectStore } = await import('../stores/inspect-store.js');

// ── The page as it is stored (admin view) ─────────────────────────────────────────────────────

const el = (
  id: number,
  element_type: string,
  ref_name: string | null,
  data_source: Record<string, unknown> | null,
  config: Record<string, unknown> = {}
): PageElement =>
  ({
    id,
    app_id: 1,
    page_id: 7,
    element_type,
    ref_name,
    config,
    data_source,
    sort_order: id,
    is_active: true,
  }) as unknown as PageElement;

/** The element types and source kinds of the instance (as of 2026-09-24), with server knowledge in them. */
const GESPEICHERT: PageElement[] = [
  el(1, 'probe-eingabe', 'eingabe', null),
  el(2, 'probe-liste', 'kunden', {
    type: 'sql',
    query:
      'SELECT id, name FROM kunden WHERE region = ${page.elements.eingabe.value} AND land = ${params.land|DE}',
  }),
  el(3, 'probe-liste', 'filme', {
    type: 'api',
    endpoint: 'https://dienst.example/filme?q=${page.elements.eingabe.value}',
    httpConnectorId: 7,
    headers: { 'X-Api-Key': '${secret:filmdienst}' },
    rootPath: 'data.items',
    skipEmptyQuery: true,
  }),
  // Master-detail: hangs on the selection in `kunden` — so transitively also on `eingabe`.
  el(4, 'probe-liste', 'details', {
    type: 'api',
    endpoint: '/kunden/${page.elements.kunden.value.id}',
    httpConnectorId: 7,
    method: 'GET',
  }),
  el(5, 'dropdown', 'auswahl', { type: 'api', endpoint: '/regionen', httpConnectorId: 7 }, {
    label: 'Region',
    placeholder: 'Alle Regionen',
    valueField: 'id',
    labelField: 'name',
  }),
  el(6, 'probe-liste', 'statisch', { type: 'static', staticData: [{ a: 1 }] }),
  el(7, 'container', 'rahmen', null, { layout: 'column', children: [8] }),
  el(8, 'probe-liste', 'kind', {
    type: 'api',
    endpoint: '/kind?r=${page.elements.eingabe.value}',
    httpConnectorId: 7,
  }),
  el(9, 'probe-liste', 'protokoll', {
    type: 'sse',
    endpoint: '/strom',
    httpConnectorId: 2,
    rootPath: 'runs',
  }),
  el(10, 'probe-liste', 'akten', {
    type: 'record',
    collection: 'akten',
    filters: { owner: '${user.USERNAME}' },
  }),
  // A chart does not read its source (only rows) — in the run it therefore appears as a sample list.
  el(11, 'probe-liste', 'verlauf', {
    type: 'api',
    endpoint: '/verlauf?von=${page.elements.eingabe.from}',
    httpConnectorId: 7,
  }),
  el(12, 'record-form', 'formular', null, {
    collection: 'agenten',
    fields: [
      {
        name: 'modell',
        type: 'select',
        optionsSource: { valueField: 'id', source: { type: 'api', endpoint: '/intern/modelle' } },
      },
      { name: 'ziel', type: 'select', optionsSource: { ref: 'kunden', valueField: 'id' } },
    ],
  }),
  el(13, 'ai-chat', 'chat', null, {
    contextSources: [{ type: 'sql', query: 'SELECT * FROM gehaltsliste', label: 'Gehälter' }],
  }),
];

/** Exactly what the server sends to a non-admin (`page-service.ts`). */
const clientSicht = (elemente: PageElement[]): PageElement[] =>
  elemente.map(
    (e) =>
      ({
        ...e,
        config: clientElementConfig(e.config),
        data_source: clientDataSourceView(e.data_source),
      }) as PageElement
  );

const CLIENT = clientSicht(GESPEICHERT);

// ── 1. Contract ───────────────────────────────────────────────────────────────────────────────

describe('Vertrag: jede Ableitung des Viewers ist für volle Quelle und Client-Sicht gleich', () => {
  const paare = GESPEICHERT.map((voll, i) => [voll.ref_name, voll, CLIENT[i]!] as const);

  it.each(paare)('%s — Abhängigkeiten und Seiten-Parameter', (_ref, voll, client) => {
    expect(collectDataSourceRefs(client.data_source).sort()).toEqual(
      collectDataSourceRefs(voll.data_source).sort()
    );
    expect(collectDataSourceParams(client.data_source).sort()).toEqual(
      collectDataSourceParams(voll.data_source).sort()
    );
  });

  it.each(paare)('%s — „hat eine Quelle", Leer-Grund, Veröffentlichen', (_ref, voll, client) => {
    expect(Boolean(client.data_source)).toBe(Boolean(voll.data_source));
    expect(hasDataSource(client)).toBe(hasDataSource(voll));
    expect(emptyReason(client)).toBe(emptyReason(voll));
    expect(shouldPublishRows(client, undefined)).toBe(shouldPublishRows(voll, undefined));
  });

  it.each(paare)('%s — was Tabelle und Auswahllisten direkt lesen', (_ref, voll, client) => {
    const v = voll.data_source;
    const c = client.data_source;
    expect(c?.type).toBe(v?.type);
    // TableElement: `sse` → `useSseRows(rootPath)`, `record` → target of the standard actions.
    if (v?.type === 'sse') expect(c?.rootPath).toBe(v.rootPath);
    if (v?.type === 'record') expect(c?.collection).toBe(v.collection);
    // TransferList loads only for `sql`, Dropdown for every existing source.
    expect(c?.type === 'sql').toBe(v?.type === 'sql');
  });

  it('der Abhängigkeitsgraph ist derselbe — auch transitiv', () => {
    const voll = buildDependencyGraph(GESPEICHERT);
    const client = buildDependencyGraph(CLIENT);
    expect(client).toEqual(voll);
    expect(getAffectedRefNames(client, 'eingabe').sort()).toEqual(
      ['details', 'filme', 'kind', 'kunden', 'verlauf'].sort()
    );
  });

  it('Formular und Laufzeit-KI erkennen ihre Server-Quelle weiterhin als vorhanden', () => {
    const formular = CLIENT.find((e) => e.ref_name === 'formular')!.config as {
      fields: Array<{ optionsSource: { source?: unknown; ref?: string } }>;
    };
    // RecordFormElement: `Boolean(src?.source)` decides between field-options and reference.
    expect(Boolean(formular.fields[0]!.optionsSource.source)).toBe(true);
    expect(Boolean(formular.fields[1]!.optionsSource.source)).toBe(false);
    expect(formular.fields[1]!.optionsSource.ref).toBe('kunden');
    // AiChat/AiSummary: `config.contextSources?.length` decides whether pageId+elementId travel.
    const chat = CLIENT.find((e) => e.ref_name === 'chat')!.config as {
      contextSources: unknown[];
    };
    expect(chat.contextSources).toHaveLength(1);
  });

  it('in der Client-Sicht steht kein Serverwissen mehr', () => {
    const text = JSON.stringify(CLIENT);
    for (const verboten of [
      'SELECT',
      'dienst.example',
      'X-Api-Key',
      'secret:',
      'httpConnectorId',
      '/intern/modelle',
      '/regionen',
      '/strom',
      'gehaltsliste',
      'USERNAME',
    ]) {
      expect(text).not.toContain(verboten);
    }
  });

  it('der app-Bereich behält, was ein Element im Browser auflöst', () => {
    const app = { APP_ID: 1, APP_NAME: 'Demo', WISSENS_SETUP: 'x', BASIS_URL: 'y' };
    const seite = clientSicht([
      el(20, 'knowledge', 'fragen', null, { knowledgeBase: '${app.WISSENS_SETUP}' }),
      el(21, 'table', 'liste', { type: 'api', endpoint: '${app.BASIS_URL}/liste' }),
    ]);
    expect(clientAppScope(app, seite)).toEqual({ APP_ID: 1, APP_NAME: 'Demo', WISSENS_SETUP: 'x' });
  });
});

// ── 2. Runtime ────────────────────────────────────────────────────────────────────────────────

/** An input field like `TextInputElement`: registers its value and triggers the dependents. */
function ProbeEingabe({ element }: { element: PageElement }) {
  const ctx = usePageContext();
  const { triggerReload } = useReloadContext();
  const ref = element.ref_name ?? '';
  return createElement('button', {
    'data-probe': ref,
    onClick: () => {
      ctx.register(ref, { value: 'Nord', _type: 'input' });
      triggerReload(ref, ctx.getTree().page.elements);
    },
  });
}

/** A data element: shows how many rows arrive. */
function ProbeListe({ element, initialData }: { element: PageElement; initialData: unknown[] }) {
  return createElement('div', { 'data-liste': element.ref_name }, String(initialData.length));
}

beforeAll(async () => {
  (globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;
  // The real elements (select, container) are registered lazily — preloaded so that both
  // runs have the same time and the first does not pay for the module loading.
  await import('../features/elements/input/DropdownElement.js');
  await import('../features/elements/container/ContainerElement.js');
  await import('../features/elements/record-form/RecordFormElement.js');
  await import('../features/elements/ai-chat/AiChatElement.js');
  registerElement({
    type: 'probe-eingabe',
    component: ProbeEingabe as never,
    label: 'Probe',
    category: 'input',
    defaultConfig: {},
    configScope: 'element.probe',
  });
  registerElement({
    type: 'probe-liste',
    component: ProbeListe as never,
    label: 'Probe',
    category: 'data',
    defaultConfig: {},
    configScope: 'element.probe',
  });
});

const KONTEXT = {
  sys: { LOCALE: 'de' },
  user: { USERNAME: 'betrachter', ROLES: [], IS_ADMIN: false },
  app: { APP_ID: 1, APP_NAME: 'Demo' },
  page: { PAGE_ID: 7, PAGE_NAME: 'Start', PAGE_SLUG: 'start', elements: {} },
  params: {},
  flow: {},
} as unknown as ContextTree;

/** The page response — the same page, once with the full configuration, once as the client view. */
function antwort(elemente: PageElement[]): ApiPageResponse {
  // Only the root elements are in the grid; the container child is rendered by its container.
  const imRaster = elemente.filter((e) => e.id !== 8);
  return {
    page: { id: 7, slug: 'start', meta: { title: 'Start' } as never },
    elements: elemente,
    layout: {
      version: 3,
      gridCols: 12,
      rowHeight: 40,
      gap: 8,
      items: imRaster.map((e, i) => ({ elementId: e.id, x: 0, y: i, w: 12, h: 1 })),
    },
    contextSnapshot: KONTEXT,
    initialData: { 2: [{ id: 1 }, { id: 2 }], 6: [{ a: 1 }], 10: [] },
    // api sources with a positive ID are deferred by the server (ADR 0097).
    deferredElementIds: [3, 4, 5, 8, 11],
  };
}

let container: HTMLDivElement;
let root: Root;
let queryClient: QueryClient;

function Huelle({ children }: { children: ReactNode }) {
  return createElement(QueryClientProvider, { client: queryClient }, children);
}

function neueWurzel() {
  act(() => root.unmount());
  root = createRoot(container);
  queryClient = new QueryClient({ defaultOptions: { queries: { retry: false } } });
}

/** Renders the page and returns the collected `/resolve` requests. */
async function seiteRendern(elemente: PageElement[], params?: Record<string, string>) {
  getMock.mockImplementation((pfad: string) => {
    if (pfad.includes('/pages/start')) return Promise.resolve({ data: antwort(elemente) });
    return Promise.resolve({ data: [] }); // ui-rules, element-types
  });
  postMock.mockImplementation((_pfad: string, body: { elementIds: number[] }) => {
    const data: Record<number, unknown[]> = {};
    for (const id of body.elementIds) data[id] = [{ id: 1, name: 'Nord' }, { id: 2, name: 'Süd' }, { id: 3, name: 'Ost' }];
    return Promise.resolve({ data });
  });
  postMock.mockClear();
  const props = { appId: 1, pageSlug: 'start', ...(params ? { params } : {}) };
  await act(async () => {
    root.render(createElement(Huelle, null, createElement(PageRenderer, props)));
  });
  // Wait for lazy elements (dropdown, container) and the reloading of the deferred sources.
  await ruhen();
  return { neuRendern: (p: Record<string, string>) => act(async () => {
    root.render(createElement(Huelle, null, createElement(PageRenderer, { ...props, params: p })));
  }) };
}

/**
 * Waits until lazy elements, reloading and the requests that follow from it are through: until
 * neither the requests nor the DOM change over ten ticks (under load that takes longer).
 */
async function ruhen() {
  let ruhig = 0;
  let vorher = '';
  for (let i = 0; i < 400 && ruhig < 10; i++) {
    await act(async () => new Promise((r) => setTimeout(r, 5)));
    const jetzt = `${postMock.mock.calls.length}|${container.innerHTML.length}`;
    ruhig = jetzt === vorher ? ruhig + 1 : 0;
    vorher = jetzt;
  }
}

const resolveAnfragen = () =>
  postMock.mock.calls
    .filter(([pfad]) => String(pfad).includes('/resolve'))
    .map(([, body]) => [...(body as { elementIds: number[] }).elementIds].sort((a, b) => a - b));

/** The options of the select `auswahl` — without the form's select fields next to it. */
const auswahlOptionen = () =>
  [...container.querySelectorAll('select')].find(
    (s) => s.options[0]?.textContent === 'Alle Regionen'
  )?.options.length;

const zeilen = (ref: string) => container.querySelector(`[data-liste="${ref}"]`)?.textContent;

beforeEach(() => {
  getMock.mockReset();
  postMock.mockReset();
  container = document.createElement('div');
  document.body.appendChild(container);
  root = createRoot(container);
  queryClient = new QueryClient({ defaultOptions: { queries: { retry: false } } });
  useAuthStore.setState({ user: { username: 'betrachter', isAdmin: false } as never });
  useInspectStore.setState({ enabled: false });
});

afterEach(() => {
  act(() => root.unmount());
  container.remove();
  useAuthStore.setState({ user: null });
});

/** A run over the page: loading, input, then the logs. */
async function lauf(elemente: PageElement[]) {
  await seiteRendern(elemente);
  const nachLaden = resolveAnfragen();
  const nachLadenZeilen = {
    kunden: zeilen('kunden'),
    filme: zeilen('filme'),
    kind: zeilen('kind'),
    statisch: zeilen('statisch'),
    optionen: auswahlOptionen(),
    // The form fetches the select values of its own source via `field-options` (A7).
    feldOptionen: postMock.mock.calls
      .filter(([pfad]) => String(pfad).includes('/field-options'))
      .map(([pfad, body]) => `${String(pfad)} ${JSON.stringify(body)}`),
  };
  postMock.mockClear();
  await act(async () => {
    (container.querySelector('[data-probe="eingabe"]') as HTMLButtonElement).click();
  });
  await ruhen();
  return { nachLaden, nachLadenZeilen, nachEingabe: resolveAnfragen() };
}

describe('Laufzeit: der PageRenderer verhält sich mit der Client-Sicht wie mit der vollen Quelle', () => {
  it('Nachladen, Optionen der Auswahl, Container-Kind und Abhängigkeitsgraph sind gleich', async () => {
    const voll = await lauf(GESPEICHERT);
    neueWurzel();
    const client = await lauf(CLIENT);

    expect(client).toEqual(voll);

    // And that is also the right thing — not just the same wrong thing twice:
    // deferred sources (api) are reloaded — each in its own fetch, so that a
    // slow one does not hold up the others —, and the select fetches its options itself.
    for (const id of [3, 4, 5, 8, 11]) expect(client.nachLaden).toContainEqual([id]);
    expect(client.nachLaden.filter((ids) => ids.length === 1 && ids[0] === 5)).toHaveLength(2);
    expect(client.nachLadenZeilen).toEqual({
      kunden: '2',
      filme: '3',
      kind: '3',
      statisch: '1',
      // Placeholder + three options from the reloading.
      optionen: 4,
      feldOptionen: ['/api/apps/1/pages/7/elements/12/field-options {"field":"modell"}'],
    });
    // An input reloads every transitive dependent — table, detail, chart, container child;
    // afterwards the detail loads once more because `kunden` publishes new rows (ADR 0138).
    expect(client.nachEingabe).toEqual([[2, 3, 4, 8, 11], [4]]);
  }, 30_000);

  it('ein Parameter-Wechsel lädt nur die Quelle nach, die ihn nennt (ADR 0135)', async () => {
    const ergebnis: number[][][] = [];
    for (const elemente of [GESPEICHERT, CLIENT]) {
      neueWurzel();
      const { neuRendern } = await seiteRendern(elemente, { land: 'DE' });
      postMock.mockClear();
      await neuRendern({ land: 'AT' });
      await ruhen();
      ergebnis.push(resolveAnfragen());
    }
    expect(ergebnis[1]).toEqual(ergebnis[0]);
    expect(ergebnis[1]).toContainEqual([2]);
  }, 30_000);
});
