import { describe, it, expect, vi, beforeAll, afterEach } from 'vitest';
import { createElement, act } from 'react';
import { createRoot, type Root } from 'react-dom/client';
import type { ContextTree, PageElement } from '@morfira/types';
import { QueryClient, QueryClientProvider } from '@tanstack/react-query';

/**
 * “New row” asks for what the record needs (ADR 0641), on the rendered table.
 *
 * Occasion: ten create windows of the example apps left out a required field of the data model —
 * mostly the relation, which no generated page could enter at all. Every save ended in `required`,
 * under a field the window did not show.
 */

vi.mock('react-i18next', () => ({
  useTranslation: () => ({ t: (key: string) => key, i18n: { language: 'de' } }),
}));
vi.mock('@tanstack/react-router', () => ({ useNavigate: () => vi.fn() }));

const SCHEMA = {
  collection: 'zeiten',
  fields: [
    {
      name: 'auftrag',
      label: 'Auftrag',
      type: 'reference',
      required: true,
      reference: { collection: 'auftraege', display: 'nummer' },
    },
    { name: 'datum', label: 'Datum', type: 'date', required: true },
    { name: 'stunden', label: 'Stunden', type: 'number' },
    { name: 'bezahlt', label: 'Bezahlt', type: 'boolean', required: true },
  ],
};
const AUFTRAEGE = [
  { key: 'A-1', label: 'Dach Müller' },
  { key: 'A-2', label: 'Dach Weber' },
];
let schemaAntwort: () => Promise<unknown>;
const getMock = vi.fn((url: string) =>
  url.includes('/options') ? Promise.resolve({ data: AUFTRAEGE }) : schemaAntwort()
);
const postMock = vi.fn((_url: string, _body: unknown) =>
  Promise.resolve({ data: { recordKey: 'Z-9' } })
);
vi.mock('../lib/api-client.js', () => ({ api: { get: getMock, post: postMock, delete: vi.fn() } }));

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

/** As a page looked that was generated before: the relation shows its label and takes no input. */
const ALT = [
  { field: 'auftrag_label', title: 'Auftrag' },
  { field: 'datum', title: 'Datum', edit: { editable: true, inputType: 'date', required: true } },
  { field: 'stunden', title: 'Stunden', edit: { editable: true, inputType: 'number' } },
];
const VERWEIS = {
  field: 'auftrag_label',
  title: 'Auftrag',
  edit: { editable: true, inputType: 'reference', required: true },
};
const ZEILEN = [
  { record_key: 'Z-1', auftrag: 'A-1', auftrag_label: 'Dach Müller', datum: '2026-12-01' },
];

let bus: ReturnType<typeof usePageContext>['bus'];
/** Stands for the button that opens the capture through its event. */
function Bus() {
  bus = usePageContext().bus;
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
  getMock.mockClear();
  postMock.mockClear();
});

const ticks = async (n = 10) => {
  for (let i = 0; i < n; i++) {
    await act(async () => {
      await new Promise((r) => setTimeout(r, 0));
    });
  }
};

async function render(
  columns: unknown[],
  editing: Record<string, unknown>,
  { warten = true } = {}
): Promise<void> {
  const element = {
    id: 7,
    app_id: 1,
    page_id: 1,
    element_type: 'table',
    ref_name: 'liste',
    config: { columns, options: { editing } },
    data_source: { type: 'record', collection: 'zeiten' },
    sort_order: 1,
    is_active: true,
  } as unknown as PageElement;
  const client = new QueryClient({ defaultOptions: { queries: { retry: false } } });
  container = document.createElement('div');
  document.body.appendChild(container);
  root = createRoot(container);
  await act(async () => {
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
            children: [
              createElement(Bus, { key: 'bus' }),
              createElement(TableElement, {
                key: 'table',
                element,
                initialData: ZEILEN,
                appId: 1,
                pageId: 1,
              }),
            ],
          }),
        }),
      })
    );
  });
  if (warten) await ticks();
}

const knopf = (text: string) =>
  [...container.querySelectorAll('button')].find((b) => b.textContent?.includes(text));
const klick = async (el: Element | undefined) => {
  await act(async () => (el as HTMLElement).click());
  await ticks(3);
};
const fenster = () => container.querySelector<HTMLElement>('.fixed');
/** The labels of the window, in their order (a star marks the required ones). */
const felder = () =>
  [...(fenster()?.querySelectorAll('label') ?? [])].map((l) => l.textContent?.trim());
const setze = async (el: HTMLInputElement | HTMLSelectElement, wert: string) => {
  const proto = el instanceof HTMLSelectElement ? HTMLSelectElement : HTMLInputElement;
  await act(async () => {
    Object.getOwnPropertyDescriptor(proto.prototype, 'value')!.set!.call(el, wert);
    el.dispatchEvent(
      new Event(el instanceof HTMLSelectElement ? 'change' : 'input', { bubbles: true })
    );
  });
};
const gesendet = () => (postMock.mock.calls.at(-1)![1] as { data: Record<string, unknown> }).data;

const ANLEGEN = { addRow: { mode: 'dialog', builtin: 'record_create' } };
schemaAntwort = () => Promise.resolve({ data: SCHEMA });

describe('Fenster „Neue Zeile“', () => {
  it('fragt nach den Pflichtfeldern, die keine Spalte erfasst, und speichert sie', async () => {
    await render(ALT, ANLEGEN);
    await klick(knopf('table.addRow'));
    // The relation takes the place of its column, the field without a column stands at the end.
    expect(felder()).toEqual(['Auftrag *', 'Datum *', 'Stunden', 'Bezahlt']);
    const auswahl = fenster()!.querySelector('select')!;
    expect([...auswahl.options].map((o) => o.textContent)).toEqual([
      '—',
      'Dach Müller',
      'Dach Weber',
    ]);
    await setze(auswahl, 'A-2');
    await setze(fenster()!.querySelector<HTMLInputElement>('input[type="date"]')!, '2026-12-23');
    await klick([...fenster()!.querySelectorAll('button')].at(-1));
    expect(postMock.mock.calls.at(-1)![0]).toBe('/api/apps/1/records/zeiten');
    // The key of the record, under the name of the field — and the untouched box as “no”.
    expect(gesendet()).toEqual({ auftrag: 'A-2', datum: '2026-12-23', bezahlt: false });
    expect(fenster()).toBeNull();
  });

  it('verlangt das ergänzte Feld wie jedes andere', async () => {
    await render(ALT, ANLEGEN);
    await klick(knopf('table.addRow'));
    await setze(fenster()!.querySelector<HTMLInputElement>('input[type="date"]')!, '2026-12-23');
    await klick([...fenster()!.querySelectorAll('button')].at(-1));
    expect(postMock).not.toHaveBeenCalled();
    expect(fenster()!.textContent).toContain('table.edit.required');
  });

  it('behält das Getippte, wenn das Datenmodell erst danach eintrifft', async () => {
    let antworten: (v: unknown) => void = () => undefined;
    schemaAntwort = () => new Promise((r) => (antworten = r));
    await render(ALT, ANLEGEN, { warten: false });
    await klick(knopf('table.addRow'));
    expect(felder()).toEqual(['Datum *', 'Stunden']);
    await setze(fenster()!.querySelector<HTMLInputElement>('input[type="number"]')!, '8');
    antworten({ data: SCHEMA });
    await ticks();
    schemaAntwort = () => Promise.resolve({ data: SCHEMA });
    expect(felder()).toEqual(['Auftrag *', 'Datum *', 'Stunden', 'Bezahlt']);
    expect(fenster()!.querySelector<HTMLInputElement>('input[type="number"]')!.value).toBe('8');
  });

  it('trägt nach, was der Klick mitgab, wenn das Feld dafür erst mit dem Datenmodell kommt', async () => {
    let antworten: (v: unknown) => void = () => undefined;
    schemaAntwort = () => new Promise((r) => (antworten = r));
    await render(
      ALT,
      { addRow: { mode: 'dialog', builtin: 'record_create', openEvent: 'buchen' } },
      { warten: false }
    );
    await act(async () =>
      bus.emit('custom', { name: 'buchen', payload: { auftrag: 'A-2', stunden: 4 } })
    );
    await setze(fenster()!.querySelector<HTMLInputElement>('input[type="number"]')!, '8');
    antworten({ data: SCHEMA });
    await ticks();
    schemaAntwort = () => Promise.resolve({ data: SCHEMA });
    expect(fenster()!.querySelector('select')!.value).toBe('A-2');
    await setze(fenster()!.querySelector<HTMLInputElement>('input[type="date"]')!, '2026-12-23');
    await klick([...fenster()!.querySelectorAll('button')].at(-1));
    // What has been typed wins over what the click passed along.
    expect(gesendet()).toEqual({
      auftrag: 'A-2',
      datum: '2026-12-23',
      stunden: 8,
      bezahlt: false,
    });
  });

  it('schickt ein still vorbelegtes Feld in seinem Typ, auch wenn eine zweite Spalte es nur zeigt', async () => {
    const still = { editable: true, inputType: 'number', scope: 'preset', defaultValue: '1.5' };
    await render(
      [ALT[1], { field: 'stunden', edit: still }, { field: 'stunden', title: 'Stunden' }],
      ANLEGEN
    );
    await klick(knopf('table.addRow'));
    await setze(fenster()!.querySelector('select')!, 'A-1');
    await setze(fenster()!.querySelector<HTMLInputElement>('input[type="date"]')!, '2026-12-23');
    await klick([...fenster()!.querySelectorAll('button')].at(-1));
    expect(gesendet()['stunden']).toBe(1.5);
  });

  it('zeigt ohne Datenmodell genau die eingerichteten Felder', async () => {
    schemaAntwort = () => Promise.reject(new Error('403'));
    await render(ALT, ANLEGEN);
    schemaAntwort = () => Promise.resolve({ data: SCHEMA });
    await klick(knopf('table.addRow'));
    expect(felder()).toEqual(['Datum *', 'Stunden']);
  });

  it('ergänzt bei einer eigenen Aktion nichts und fragt dafür kein Datenmodell ab', async () => {
    await render(ALT, { addRow: { mode: 'dialog', actionId: 4 } });
    expect(getMock).not.toHaveBeenCalled();
    await klick(knopf('table.addRow'));
    expect(felder()).toEqual(['Datum *', 'Stunden']);
  });

  it('gibt einer Tabelle ohne Eingabe-Spalte keinen Knopf', async () => {
    await render(
      ALT.map(({ field, title }) => ({ field, title })),
      ANLEGEN
    );
    expect(knopf('table.addRow')).toBeUndefined();
    expect(getMock).not.toHaveBeenCalled();
  });
});

describe('Entwurfszeile', () => {
  const INLINE = { addRow: { mode: 'inline', builtin: 'record_create' } };
  const haken = { field: 'bezahlt', edit: { editable: true, inputType: 'checkbox' } };

  it('weicht dem Fenster, solange der Zeile die Zelle für ein Pflichtfeld fehlt', async () => {
    await render(ALT, INLINE);
    await klick(knopf('table.addRow'));
    expect(container.querySelector('[data-draft-row]')).toBeNull();
    expect(felder()).toEqual(['Auftrag *', 'Datum *', 'Stunden', 'Bezahlt']);
  });

  it('erfasst einen Verweis in der Spalte, die seine Bezeichnung zeigt', async () => {
    await render([VERWEIS, ...ALT.slice(1), haken], INLINE);
    await klick(knopf('table.addRow'));
    expect(fenster()).toBeNull();
    const zeile = container.querySelector<HTMLElement>('[data-draft-row]')!;
    const auswahl = zeile.querySelector('select')!;
    await setze(auswahl, 'A-1');
    await setze(zeile.querySelector<HTMLInputElement>('input[type="date"]')!, '2026-12-23');
    await act(async () => {
      auswahl.dispatchEvent(new KeyboardEvent('keydown', { key: 'Enter', bubbles: true }));
    });
    await ticks(3);
    expect(gesendet()).toEqual({ auftrag: 'A-1', datum: '2026-12-23', bezahlt: false });
    expect(container.querySelector('[data-draft-row]')).toBeNull();
  });
});

describe('Zelle eines Verweises', () => {
  it('zeigt die Bezeichnung, bietet die Datensätze an und schreibt den Schlüssel', async () => {
    await render([VERWEIS], { saveBuiltin: 'record_save_cell' });
    const zelle = [...container.querySelectorAll('tbody span')].find(
      (s) => s.textContent === 'Dach Müller'
    )!;
    await act(async () => {
      zelle.dispatchEvent(new MouseEvent('dblclick', { bubbles: true }));
    });
    // Before the list is there the row already says what the key stands for.
    expect(container.querySelector('tbody select')!.textContent).toContain('Dach Müller');
    await ticks(3);
    const auswahl = container.querySelector<HTMLSelectElement>('tbody select')!;
    expect(auswahl.value).toBe('A-1');
    await setze(auswahl, 'A-2');
    await ticks(3);
    expect(postMock.mock.calls.at(-1)![1]).toMatchObject({
      recordKey: 'Z-1',
      data: { auftrag: 'A-2' },
    });
  });
});
