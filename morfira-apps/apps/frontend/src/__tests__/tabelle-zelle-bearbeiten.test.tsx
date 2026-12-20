import { describe, it, expect, vi, beforeAll, afterEach } from 'vitest';
import { createElement, act, type ReactElement } from 'react';
import { createRoot, type Root } from 'react-dom/client';
import type { ContextTree, PageElement } from '@morfira/types';

import { createCellEditSession } from '../features/elements/table/cell-edit-session.js';
import {
  lacksOwnOptions,
  withSchemaOptions,
  type EditConfigDef,
} from '../features/elements/table/table-edit.js';

type Col = { field: string; edit?: EditConfigDef };

/**
 * Editing directly in the table (ADR 0265) — two findings from operation, checked via double click:
 *
 * 1. A column with input type “Auswahl” (selection) but without values of its own offered an empty dropdown,
 *    although the table's data model knows the allowed values (live: `ip_adressen.bereich`).
 * 2. Several cells could be opened side by side — a dropdown does not close on
 *    leaving, so every one that had been clicked stayed open.
 */

vi.mock('react-i18next', () => ({
  useTranslation: () => ({ t: (key: string) => key, i18n: { language: 'de' } }),
}));
vi.mock('@tanstack/react-router', () => ({ useNavigate: () => vi.fn() }));
vi.mock('../lib/api-client.js', () => ({ api: { get: vi.fn(), post: vi.fn(), delete: vi.fn() } }));

/** The write table's data model, as `GET …/records/:collection/schema` delivers it. */
let schema: { collection: string; fields: unknown[] } | null = null;
const schemaRequests: Array<{ key: unknown[]; enabled: unknown }> = [];
vi.mock('@tanstack/react-query', () => ({
  useQuery: (opts: {
    queryKey: unknown[];
    enabled?: unknown;
    select?: (r: unknown) => unknown;
  }) => {
    if (opts.queryKey[0] !== 'record-schema') return { data: undefined, isFetching: false };
    schemaRequests.push({ key: opts.queryKey, enabled: opts.enabled });
    const data = opts.enabled && schema ? opts.select!({ data: schema }) : undefined;
    return { data, isFetching: false };
  },
  useQueryClient: () => ({ invalidateQueries: vi.fn() }),
}));

const { default: TableElement } = await import('../features/elements/table/TableElement.js');
const { PageContextProvider } = await import('../features/page-context/PageContextProvider.js');
const { ReloadContext } = await import('../features/page-viewer/reload-context.js');

const BEREICHE = ['Drucker / Scanner', 'Server', 'Kameras'];

const rows = [
  { record_key: 'a', bereich: 'Server', user: 'admin', bezeichnung: 'NAS' },
  { record_key: 'b', bereich: 'Kameras', user: 'root', bezeichnung: 'Hof' },
];

function table(columns: unknown[]): PageElement {
  return {
    id: 18906,
    app_id: 1,
    page_id: 1,
    element_type: 'table',
    ref_name: 'ip_adressen',
    config: {
      columns,
      options: { pagination: false, editing: { saveBuiltin: 'record_save_cell' } },
    },
    data_source: { type: 'record', collection: 'ip_adressen' },
    sort_order: 0,
    is_active: true,
  } as unknown as PageElement;
}

/** As on the live page: `bereich` with a selection without values, `user` with its own values, text. */
const LIVE_COLUMNS = [
  { field: 'bereich', title: 'Bereich', edit: { editable: true, inputType: 'select' } },
  {
    field: 'user',
    title: 'User',
    edit: { editable: true, inputType: 'select', options: ['admin', 'root'] },
  },
  { field: 'bezeichnung', title: 'Bezeichnung', edit: { editable: true } },
];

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
  schema = null;
  schemaRequests.length = 0;
});

function render(columns: unknown[]): HTMLDivElement {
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
      children: createElement(TableElement, {
        element: table(columns),
        initialData: rows,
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

/** The read view of an editable cell: row `row` (0-based), column by content. */
function cell(text: string): HTMLElement {
  const found = [...container.querySelectorAll<HTMLElement>('span[title="table.edit.hint"]')].find(
    (s) => s.textContent === text
  );
  expect(found, `Zelle „${text}"`).toBeTruthy();
  return found!;
}

function doubleClick(el: HTMLElement) {
  act(() => {
    el.dispatchEvent(new MouseEvent('dblclick', { bubbles: true }));
  });
}

const openEditors = () => container.querySelectorAll('tbody select, tbody input');
const optionTexts = (select: Element) =>
  [...select.querySelectorAll('option')].map((o) => o.textContent).filter((x) => x !== '—');

describe('Auswahl-Spalte ohne eigene Werte', () => {
  it('bietet die Auswahlwerte des Datenmodells an', () => {
    schema = {
      collection: 'ip_adressen',
      fields: [{ name: 'bereich', type: 'select', options: BEREICHE }],
    };
    render(LIVE_COLUMNS);
    doubleClick(cell('Server'));
    const select = container.querySelector('tbody select');
    expect(select, 'Aufklappfeld der Zelle').toBeTruthy();
    expect(optionTexts(select!)).toEqual(BEREICHE);
    expect(schemaRequests.at(-1)).toEqual({
      key: ['record-schema', 1, 'ip_adressen'],
      enabled: true,
    });
  });

  it('behält eigene Werte einer Spalte — sie sind eine Entscheidung des Bauenden', () => {
    schema = {
      collection: 'ip_adressen',
      fields: [{ name: 'user', type: 'select', options: ['admin', 'erika', 'root'] }],
    };
    render(LIVE_COLUMNS);
    doubleClick(cell('admin'));
    expect(optionTexts(container.querySelector('tbody select')!)).toEqual(['admin', 'root']);
  });

  it('fragt das Datenmodell gar nicht erst, wenn jede Auswahl-Spalte eigene Werte hat', () => {
    render(LIVE_COLUMNS.filter((c) => c.field !== 'bereich'));
    expect(schemaRequests.every((r) => r.enabled === false)).toBe(true);
  });
});

describe('Höchstens eine Zelle in Bearbeitung', () => {
  it('schließt die offene Auswahl, wenn eine andere Zelle geöffnet wird', () => {
    schema = {
      collection: 'ip_adressen',
      fields: [{ name: 'bereich', type: 'select', options: BEREICHE }],
    };
    render(LIVE_COLUMNS);
    doubleClick(cell('Server'));
    doubleClick(cell('Kameras'));
    doubleClick(cell('root'));
    expect(openEditors()).toHaveLength(1);
    expect(optionTexts(openEditors()[0]!)).toEqual(['admin', 'root']);
  });

  it('lässt sich nach dem Schließen erneut öffnen', () => {
    render(LIVE_COLUMNS);
    doubleClick(cell('admin'));
    doubleClick(cell('NAS'));
    expect(openEditors()).toHaveLength(1);
    doubleClick(cell('admin'));
    expect(openEditors()).toHaveLength(1);
    expect(container.querySelector('tbody select')).toBeTruthy();
  });
});

describe('withSchemaOptions', () => {
  const fields = [
    { name: 'bereich', options: BEREICHE },
    { name: 'leer', options: [] },
  ];

  it('ergänzt nur Auswahl-Spalten ohne Werte und ohne Wertequelle', () => {
    const cols: Col[] = [
      { field: 'bereich', edit: { editable: true, inputType: 'select' as const } },
      {
        field: 'quelle',
        edit: {
          editable: true,
          inputType: 'select' as const,
          optionsSource: { ref: 'x', valueField: 'v' },
        },
      },
      { field: 'text', edit: { editable: true, inputType: 'text' as const } },
    ];
    const out = withSchemaOptions(cols, [...fields, { name: 'quelle', options: ['q'] }]);
    expect(out[0]!.edit?.options).toEqual(BEREICHE);
    expect(out[1]).toBe(cols[1]);
    expect(out[2]).toBe(cols[2]);
  });

  it('gibt ohne Datenmodell oder ohne Bedarf dieselbe Liste zurück', () => {
    const cols = [{ field: 'bereich', edit: { editable: true, inputType: 'select' as const } }];
    expect(withSchemaOptions(cols, undefined)).toBe(cols);
    const ohneBedarf = [{ field: 'bereich', edit: { editable: true, options: ['a'] } }];
    expect(withSchemaOptions(ohneBedarf, fields)).toBe(ohneBedarf);
  });

  it('lässt eine Spalte leer, deren Feld keine Werte hat', () => {
    const cols: Col[] = [
      { field: 'leer', edit: { editable: true, inputType: 'autocomplete' as const } },
    ];
    expect(withSchemaOptions(cols, fields)[0]!.edit?.options).toBeUndefined();
  });

  it('lacksOwnOptions verlangt eine bearbeitbare Auswahl', () => {
    expect(lacksOwnOptions({ editable: true, inputType: 'select' })).toBe(true);
    expect(lacksOwnOptions({ editable: false, inputType: 'select' })).toBe(false);
    expect(lacksOwnOptions({ editable: true, inputType: 'select', options: ['a'] })).toBe(false);
    expect(lacksOwnOptions(undefined)).toBe(false);
  });
});

describe('createCellEditSession', () => {
  it('schließt beim Öffnen die bisher offene Zelle', () => {
    const session = createCellEditSession();
    const a = vi.fn();
    const b = vi.fn();
    session.open(a);
    session.open(b);
    expect(a).toHaveBeenCalledTimes(1);
    expect(b).not.toHaveBeenCalled();
  });

  it('eine veraltete Abmeldung meldet die neue Zelle nicht ab', () => {
    const session = createCellEditSession();
    const a = vi.fn();
    const b = vi.fn();
    const c = vi.fn();
    const releaseA = session.open(a);
    session.open(b);
    releaseA();
    session.open(c);
    expect(b).toHaveBeenCalledTimes(1);
  });

  it('nach der Abmeldung schließt das nächste Öffnen nichts', () => {
    const session = createCellEditSession();
    const a = vi.fn();
    session.open(a)();
    session.open(vi.fn());
    expect(a).not.toHaveBeenCalled();
  });
});
