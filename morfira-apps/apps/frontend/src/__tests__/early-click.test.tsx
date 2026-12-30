import { afterEach, beforeAll, describe, expect, it, vi } from 'vitest';
import { act, createElement, type ReactNode } from 'react';
import { createRoot, type Root } from 'react-dom/client';
import { readFileSync, readdirSync } from 'node:fs';
import { join, relative, resolve } from 'node:path';
import type { ContextTree, PageElement } from '@morfira/types';
import { QueryClient, QueryClientProvider } from '@tanstack/react-query';

/**
 * A click before the dialog or the table is loaded (ADR 0641), on the real elements. In the browser it
 * was reproduced by holding back a single file: the header button was there, the dialog not yet — the
 * click did nothing, although the page already counted as ready.
 */

vi.mock('react-i18next', () => ({
  useTranslation: () => ({ t: (key: string) => key, i18n: { language: 'de' } }),
}));
vi.mock('@tanstack/react-router', () => ({ useNavigate: () => vi.fn(), useParams: () => ({}) }));
vi.mock('../lib/api-client.js', () => ({
  api: { get: vi.fn(() => new Promise(() => undefined)), post: vi.fn() },
  ApiClientError: class ApiClientError extends Error {},
}));

const { default: DialogElement } = await import('../features/elements/dialog/DialogElement.js');
const { default: TableElement } = await import('../features/elements/table/TableElement.js');
const { PageContextProvider } = await import('../features/page-context/PageContextProvider.js');
const { usePageContext } = await import('../features/page-context/use-page-context.js');
const { ReloadContext } = await import('../features/page-viewer/reload-context.js');

const context = {
  params: {},
  page: { PAGE_ID: 1, PAGE_NAME: 'Test', PAGE_SLUG: 'test', elements: {} },
  user: { USERNAME: 'tester', DISPLAY_NAME: 'Tester', USER_ID: '1' },
  app: { APP_ID: 1, APP_NAME: 'Test' },
  sys: {},
  flow: {},
} as unknown as ContextTree;
const element = (element_type: string, config: unknown, data_source: unknown = null) =>
  ({
    id: 7,
    app_id: 1,
    page_id: 1,
    element_type,
    ref_name: element_type,
    config,
    data_source,
    sort_order: 1,
    is_active: true,
  }) as unknown as PageElement;

const DIALOG = element('dialog', {
  title: 'Zeit buchen',
  openEvent: 'buchen',
  closeEvent: 'fertig',
});
const TABLE = element(
  'table',
  {
    columns: [{ field: 'titel', title: 'Titel', edit: { editable: true } }],
    options: {
      editing: {
        addRow: { mode: 'dialog', builtin: 'record_create', openEvent: 'buchen', title: 'Neu' },
      },
    },
  },
  { type: 'record', collection: 'eintraege' }
);

let bus: ReturnType<typeof usePageContext>['bus'];
/** Stands for the button: it is on the page before the element it opens. */
function Button() {
  bus = usePageContext().bus;
  return null;
}

let host: HTMLDivElement;
let root: Root;
const client = new QueryClient({ defaultOptions: { queries: { retry: false } } });
const page = (loaded: ReactNode) =>
  act(async () =>
    root.render(
      createElement(QueryClientProvider, {
        client,
        children: createElement(PageContextProvider, {
          initialContext: context,
          children: createElement(ReloadContext.Provider, {
            value: {
              liveData: {},
              reloadingIds: new Set<number>(),
              elementErrors: {},
              triggerReload: vi.fn(),
              triggerReloadMany: vi.fn(),
              reloadAll: vi.fn(),
            },
            children: [createElement(Button, { key: 'b' }), loaded],
          }),
        }),
      })
    )
  );
const click = (name = 'buchen', payload?: unknown) =>
  act(async () => bus.emit('custom', { name, ...(payload ? { payload } : {}) }));

beforeAll(() => {
  (globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;
});
afterEach(() => {
  act(() => root.unmount());
  host.remove();
});
const start = async () => {
  host = document.createElement('div');
  document.body.appendChild(host);
  root = createRoot(host);
  await page(null);
};

describe.each([
  ['das Fenster', DialogElement, DIALOG, 'Zeit buchen'],
  ['die Erfassung der Tabelle', TableElement, TABLE, 'Neu'],
] as const)('früher Klick: %s', (_name, Component, el, title) => {
  const component = (key = 'e') =>
    createElement(Component as typeof DialogElement, {
      key,
      element: el,
      initialData: [],
      appId: 1,
      pageId: 1,
    });
  const window = () => host.querySelector('.fixed');
  const close = async () => {
    const button = [...host.querySelectorAll('.fixed button')].find((b) =>
      /common\.(close|cancel)|table\.edit\.cancel/.test(
        `${b.getAttribute('aria-label')} ${b.getAttribute('title')} ${b.textContent}`
      )
    );
    await act(async () => (button as HTMLElement).click());
  };

  it('öffnet sich, sobald es geladen ist — einmal, und bleibt danach zu', async () => {
    await start();
    await click();
    await click();
    expect(window()).toBeNull();
    await page(component());
    expect(window()?.textContent).toContain(title);
    await close();
    expect(window()).toBeNull();
    // The element leaves and comes back (another tab): the old click is used up.
    await page(null);
    await page(component('again'));
    expect(window()).toBeNull();
    await click();
    expect(window()?.textContent).toContain(title);
  });

  it('bleibt zu, wenn niemand geklickt hat', async () => {
    await start();
    await click('etwas-anderes');
    await page(component());
    expect(window()).toBeNull();
  });
});

describe('schließen', () => {
  it('ein Schließ-Ereignis wartet nicht: was noch nicht offen ist, hat später nichts zu schließen', async () => {
    await start();
    await click('fertig');
    await page(
      createElement(DialogElement, {
        key: 'd',
        element: { ...DIALOG, config: { ...DIALOG.config, openOnLoad: true } },
        initialData: [],
        appId: 1,
        pageId: 1,
      })
    );
    expect(host.querySelector('.fixed')).not.toBeNull();
    await click('fertig');
    expect(host.querySelector('.fixed')).toBeNull();
  });
});

/**
 * Guard: an element that a named event addresses subscribes with `receive`. `on('custom', …)` in an
 * element is the old way — it works in every test and loses the click only on a slow line.
 */
describe('Wächter: Elemente empfangen, sie lauschen nicht', () => {
  const ELEMENTS = resolve(process.cwd(), 'src/features/elements');
  const sources = (dir: string): string[] =>
    readdirSync(dir, { withFileTypes: true }).flatMap((e) =>
      e.isDirectory()
        ? e.name === '__tests__'
          ? []
          : sources(join(dir, e.name))
        : /\.tsx?$/.test(e.name)
          ? [join(dir, e.name)]
          : []
    );
  const matches = (pattern: RegExp) =>
    sources(ELEMENTS).flatMap((file) =>
      [...readFileSync(file, 'utf8').matchAll(pattern)].map((m) => ({
        file: relative(ELEMENTS, file),
        after: readFileSync(file, 'utf8').slice(m.index, m.index + 120),
      }))
    );

  it("on('custom') steht in einem Element nur zum Schließen eines Fensters", () => {
    const listening = matches(/bus\.on\('custom'/g);
    expect(listening.map((m) => m.file)).toEqual(['dialog/DialogElement.tsx']);
    expect(listening[0]!.after).toContain('evt.name === cfg.closeEvent');
  });

  it('Fenster und Tabelle empfangen ihr openEvent', () => {
    expect([...new Set(matches(/bus\.receive\(/g).map((m) => m.file))].sort()).toEqual([
      'dialog/DialogElement.tsx',
      'table/TableElement.tsx',
    ]);
  });
});
