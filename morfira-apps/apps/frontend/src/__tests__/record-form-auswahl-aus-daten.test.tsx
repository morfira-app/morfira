import { describe, it, expect, vi, beforeAll, afterEach } from 'vitest';
import { createElement, act, type ReactElement } from 'react';
import { createRoot, type Root } from 'react-dom/client';
import type { ContextTree, PageElement } from '@morfira/types';
import { QueryClient, QueryClientProvider } from '@tanstack/react-query';

/**
 * A select field gets its values from live data (A7).
 *
 * Until now a `record-form` field only knew fixed `options`. In every administration form there was
 * therefore a free-text field with a hint instead of a selection — “Name aus der Modell-Liste”,
 * “Schlüssel aus der Rezept-Tabelle darüber” (name from the model list, key from the recipe table above). The user had to know the value and type it
 * without error, and a typo was only noticed at the remote system.
 *
 * What is tested is the **shape that a real element registers** (`rows` carries the rows,
 * `value` the selection) — not a hand-built context that no element ever produces.
 */

vi.mock('react-i18next', () => ({
  useTranslation: () => ({ t: (key: string) => key, i18n: { language: 'de' } }),
}));
const postMock = vi.fn();
vi.mock('../lib/api-client.js', () => ({ api: { post: postMock, get: vi.fn() } }));

const { default: RecordFormElement } = await import(
  '../features/elements/record-form/RecordFormElement.js'
);
const { PageContextProvider } = await import('../features/page-context/PageContextProvider.js');
const { ReloadContext } = await import('../features/page-viewer/reload-context.js');

const MODELLE = [
  { id: 1, name: 'gpt-4o', provider: 'openai' },
  { id: 2, name: 'claude-opus', provider: 'anthropic' },
];

function kontext(elemente: Record<string, unknown>): ContextTree {
  return {
    params: {},
    page: { PAGE_ID: 1, PAGE_NAME: 'Test', PAGE_SLUG: 'test', elements: elemente },
    user: { USERNAME: 'tester', DISPLAY_NAME: 'Tester', USER_ID: '1' },
    app: { APP_ID: 1, APP_NAME: 'Test' },
    sys: {},
    flow: {},
  } as unknown as ContextTree;
}

let container: HTMLDivElement;
let root: Root;

beforeAll(() => {
  (globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;
});
afterEach(() => {
  act(() => root.unmount());
  container.remove();
});

function rendere(feld: Record<string, unknown>, ctx: ContextTree): HTMLDivElement {
  const element = {
    id: 5,
    app_id: 1,
    page_id: 1,
    element_type: 'record-form',
    ref_name: 'form',
    config: { fields: [feld], submitActionId: 42 },
    data_source: null,
    sort_order: 1,
    is_active: true,
  } as unknown as PageElement;
  // The form runs a query for `reference` fields — without a client even rendering throws.
  const client = new QueryClient({ defaultOptions: { queries: { retry: false } } });
  const tree: ReactElement = createElement(QueryClientProvider, { client, children: createElement(PageContextProvider, {
    initialContext: ctx,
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
  }) });
  container = document.createElement('div');
  document.body.appendChild(container);
  root = createRoot(container);
  act(() => root.render(tree));
  return container;
}

const werte = (c: HTMLElement) =>
  [...c.querySelectorAll('select option')].map((o) => (o as HTMLOptionElement).value).filter(Boolean);
const beschriftungen = (c: HTMLElement) =>
  [...c.querySelectorAll('select option')].map((o) => o.textContent ?? '').filter(Boolean);

describe('record-form: Auswahl aus lebenden Daten', () => {
  const FELD = { name: 'model', label: 'Modell', type: 'select' };

  it('nimmt die Zeilen einer Tabelle, auch ohne Auswahl', () => {
    const c = rendere(
      { ...FELD, optionsSource: { ref: 'modelle', valueField: 'name' } },
      kontext({ modelle: { value: null, _type: 'table', selectedRows: [], rows: MODELLE } })
    );
    expect(werte(c)).toEqual(['gpt-4o', 'claude-opus']);
  });

  it('zeigt das Anzeigefeld und schickt das Wertfeld', () => {
    const c = rendere(
      { ...FELD, optionsSource: { ref: 'modelle', valueField: 'id', labelField: 'name' } },
      kontext({ modelle: { value: null, rows: MODELLE } })
    );
    expect(werte(c)).toEqual(['1', '2']);
    expect(beschriftungen(c)).toEqual(['gpt-4o', 'claude-opus']);
  });

  it('eine feste Liste wirkt weiter', () => {
    const c = rendere({ ...FELD, options: ['a', 'b'] }, kontext({}));
    expect(werte(c)).toEqual(['a', 'b']);
  });

  it('eine Quelle, die es nicht gibt, ergibt eine leere Auswahl statt eines Absturzes', () => {
    const c = rendere({ ...FELD, optionsSource: { ref: 'fehlt', valueField: 'name' } }, kontext({}));
    expect(werte(c)).toEqual([]);
    expect(c.querySelector('select'), 'das Feld steht trotzdem da').toBeTruthy();
  });

  it('holt die Werte über eine eigene Datenquelle, ohne Quell-Element auf der Seite', async () => {
    // The way for administration forms: The model list should not sit on the agent page
    // just so that a field can read it. Loading happens server-side; the source itself **never**
    // travels over the wire, the server reads it from the stored configuration.
    postMock.mockResolvedValue({
      data: { options: [{ value: 'gpt-4o', label: 'GPT-4o' }], truncated: false },
    });
    const c = rendere(
      { ...FELD, optionsSource: { source: { type: 'api' }, valueField: 'name' } },
      kontext({})
    );
    // TanStack Query needs a few ticks until the response is in the state.
    for (let i = 0; i < 20 && werte(c).length === 0; i++) {
      await act(async () => {
        await new Promise((r) => setTimeout(r, 10));
      });
    }
    expect(werte(c)).toEqual(['gpt-4o']);

    const [pfad, rumpf] = postMock.mock.calls.at(-1) as [string, Record<string, unknown>];
    expect(pfad).toContain('/field-options');
    expect(rumpf, 'nur der Feldname reist mit').toEqual({ field: 'model' });
    expect(JSON.stringify(rumpf), 'die Quelle bleibt auf dem Server').not.toContain('type');
  });

  it('eine Mehrfachauswahl hält ein Array, keinen kommagetrennten Text (A8)', () => {
    // Core expects `list[str]` explicitly for `skills` and `collections`. The form
    // serializes array values as JSON anyway, and the target action takes them up again with
    // `$fromJson` — a string would have had to be split by the remote system first.
    const c = rendere(
      { name: 'skills', label: 'Skills', type: 'multiselect', options: ['a', 'b', 'c'] },
      kontext({})
    );
    const feld = c.querySelector('select') as HTMLSelectElement;
    expect(feld.multiple, 'mehrere Werte wählbar').toBe(true);
    expect(werte(c)).toEqual(['a', 'b', 'c']);
  });

  it('die Mehrfachauswahl nimmt dieselben Quellen wie die Einzelauswahl', () => {
    const c = rendere(
      {
        name: 'collections',
        type: 'multiselect',
        optionsSource: { ref: 'modelle', valueField: 'name' },
      },
      kontext({ modelle: { value: null, rows: MODELLE } })
    );
    expect(werte(c)).toEqual(['gpt-4o', 'claude-opus']);
  });
});
