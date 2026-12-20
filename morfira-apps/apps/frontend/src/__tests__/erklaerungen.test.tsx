import { describe, it, expect, vi, beforeAll, afterEach } from 'vitest';
import { createElement, act, type ReactElement } from 'react';
import { createRoot, type Root } from 'react-dom/client';
import type { ContextTree, PageElement } from '@morfira/types';

/**
 * Explanations where they are needed — checked on the **rendered** result.
 *
 * In the Core Console 103 of 203 form fields carried their explanation in parentheses in the
 * label, 32 pages had no page help, and an empty table explained the
 * mechanics (“abgefragt, nichts geliefert” = queried, nothing delivered) instead of the matter. Three places therefore get a
 * place of their own for text:
 *
 * - `fields[].helpText` — below the form field
 * - `columns[].description` — as a tooltip on the column header
 * - `options.emptyText` — instead of the default sentence, **only** if the source delivered nothing
 */

const navigate = vi.fn(() => Promise.resolve());
vi.mock('react-i18next', () => ({
  useTranslation: () => ({
    t: (key: string, opts?: Record<string, unknown>) =>
      opts && 'label' in opts ? `${key}:${String(opts['label'])}` : key,
    i18n: { language: 'de' },
  }),
}));
vi.mock('@tanstack/react-router', () => ({
  useNavigate: () => navigate,
  useParams: () => ({}),
}));
vi.mock('../lib/api-client.js', () => ({
  api: { get: vi.fn(), post: vi.fn(), delete: vi.fn() },
}));
vi.mock('@tanstack/react-query', () => ({
  useQuery: () => ({ data: undefined, isFetching: false, isError: false }),
  useQueryClient: () => ({ invalidateQueries: vi.fn() }),
}));

const { default: TableElement } = await import('../features/elements/table/TableElement.js');
const { default: RecordFormElement } = await import(
  '../features/elements/record-form/RecordFormElement.js'
);
const { PageContextProvider } = await import('../features/page-context/PageContextProvider.js');
const { ReloadContext } = await import('../features/page-viewer/reload-context.js');

const context = {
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
});

function rendere(element: PageElement, daten: Record<string, unknown>[]): HTMLDivElement {
  const komponente = element.element_type === 'table' ? TableElement : RecordFormElement;
  const tree: ReactElement = createElement(PageContextProvider, {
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
      children: createElement(komponente, {
        element,
        initialData: daten,
        appId: 1,
        pageId: 1,
      }),
    }),
  });
  container = document.createElement('div');
  document.body.appendChild(container);
  root = createRoot(container);
  act(() => root.render(tree));
  return container;
}

const baustein = (typ: string, config: unknown, quelle: unknown = null): PageElement =>
  ({
    id: 7,
    app_id: 1,
    page_id: 1,
    element_type: typ,
    ref_name: 'probe',
    config,
    data_source: quelle,
    sort_order: 1,
    is_active: true,
  }) as unknown as PageElement;

describe('Erklärung am Formularfeld (H4)', () => {
  it('zeigt den Hilfetext unter dem Feld', () => {
    const c = rendere(
      baustein('record-form', {
        // Without a target a form counts as unconfigured and shows its fields not at all.
        submitActionId: 1,
        fields: [
          {
            name: 'assigned_to',
            label: 'Zuständig',
            type: 'text',
            helpText: 'z. B. agent:recherche oder human:anna',
          },
        ],
      }),
      []
    );
    expect(c.textContent).toContain('z. B. agent:recherche oder human:anna');
    // The label stays short — that is the purpose of the exercise.
    expect(c.querySelector('label')?.textContent?.trim()).toBe('Zuständig');
  });

  it('zeigt ihn auch am Ja/Nein-Feld, das eine eigene Bauform hat', () => {
    const c = rendere(
      baustein('record-form', {
        // Without a target a form counts as unconfigured and shows its fields not at all.
        submitActionId: 1,
        fields: [
          {
            name: 'enforce',
            label: 'Hart erzwingen',
            type: 'boolean',
            helpText: 'Bei Überschreitung wird abgelehnt statt nur gewarnt.',
          },
        ],
      }),
      []
    );
    expect(c.textContent).toContain('Bei Überschreitung wird abgelehnt');
  });
});

describe('Erklärung am Spaltenkopf (H5)', () => {
  it('hängt die Beschreibung als Tooltip an den Kopf', () => {
    const c = rendere(
      baustein('table', {
        columns: [
          { field: 'name', title: 'Name' },
          { field: 'warn_pct', title: 'Warn %', description: 'Anteil des Limits, ab dem gewarnt wird.' },
        ],
        options: { pagination: false },
      }),
      [{ name: 'a', warn_pct: 80 }]
    );
    const koepfe = [...c.querySelectorAll('th')];
    const mitTooltip = koepfe.find((th) => th.title !== '');
    expect(mitTooltip?.title).toBe('Anteil des Limits, ab dem gewarnt wird.');
    // Columns without a description do not get an empty tooltip forced on them.
    expect(koepfe.filter((th) => th.title !== '').length).toBe(1);
  });
});

describe('Erklärung im Leerzustand (H6)', () => {
  const leereTabelle = (options: Record<string, unknown>) =>
    baustein('table', { columns: [{ field: 'name', title: 'Name' }], options }, { type: 'api' });

  it('ersetzt den Standardsatz, wenn die Quelle nichts lieferte', () => {
    const c = rendere(
      leereTabelle({
        pagination: false,
        emptyText: 'Noch kein Budget. Ein Budget begrenzt die Kosten je Tag.',
      }),
      []
    );
    expect(c.textContent).toContain('Noch kein Budget');
  });

  it('verdeckt aber keinen Baufehler: ohne Datenquelle bleibt der Hinweis stehen', () => {
    // `data_source: null` means “never connected”. A friendly domain text hid that nothing
    // will ever arrive here — the empty state must then name the cause.
    const ohneQuelle = baustein('table', {
      columns: [{ field: 'name', title: 'Name' }],
      options: { pagination: false, emptyText: 'Noch kein Budget.' },
    });
    const c = rendere(ohneQuelle, []);
    expect(c.textContent).not.toContain('Noch kein Budget.');
  });
});
