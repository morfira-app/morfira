import { describe, it, expect, vi, beforeAll, afterEach } from 'vitest';
import { createElement, act } from 'react';
import { createRoot, type Root } from 'react-dom/client';
import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import type { DataTableColumn, ServerTableState } from '../features/elements/table/DataTable.js';

/**
 * Table in server mode (existing-data finding B5, 2026-11).
 *
 * 1. **The first page came three times.** The query key carried the values of all page elements —
 *    including that of the table itself, which publishes its loaded rows as its own value. Every
 *    response thus changed the key of the next query (in the browser: three identical calls
 *    of the paging route after the page load, three times `$skip=0` at the remote system).
 * 2. **A filter left the table on page 2.** The reset to page 1 hung on
 *    `paginated`, which is off in server mode.
 *
 * A real change — a different element, a filter, a sort — still reloads.
 */

const post = vi.fn();
vi.mock('../lib/api-client.js', () => ({ api: { post: (...a: unknown[]) => post(...a) } }));
vi.mock('react-i18next', () => ({
  useTranslation: () => ({ t: (key: string) => key, i18n: { language: 'de' } }),
}));

const { quellenBezug, quellenElemente, useSeitenNachNachladen, useServerRows } =
  await import('../features/elements/table/use-server-rows.js');
const { default: DataTable } = await import('../features/elements/table/DataTable.js');

let container: HTMLDivElement | null = null;
let root: Root | null = null;

beforeAll(() => {
  (globalThis as unknown as { IS_REACT_ACT_ENVIRONMENT: boolean }).IS_REACT_ACT_ENVIRONMENT = true;
});

afterEach(() => {
  act(() => root?.unmount());
  container?.remove();
  container = null;
  root = null;
  post.mockReset();
});

const ZUSTAND: ServerTableState = { pageIndex: 0, pageSize: 10, sorting: [], columnFilters: [] };

function Probe({
  elements,
  refs = { suche: false },
  elementId = 3,
  imNachladen = false,
}: {
  elements: Record<string, unknown>;
  refs?: Readonly<Record<string, boolean>>;
  elementId?: number;
  imNachladen?: boolean;
}) {
  const r = useServerRows({
    appId: 1,
    pageId: 2,
    elementId,
    state: ZUSTAND,
    context: { params: {}, flow: {}, elements },
    aggregates: [],
    enabled: true,
    refs,
  });
  useSeitenNachNachladen({
    enabled: true,
    imNachladen,
    bezug: r.bezug,
    holt: r.isLoading,
    geholtAm: r.geholtAm,
    queryKey: ['table-server-page', 1, 2, elementId],
  });
  return null;
}

/** Records any number of probe tables into a shared buffer. */
function buehne() {
  const client = new QueryClient({
    defaultOptions: { queries: { retry: false, staleTime: 30_000 } },
  });
  container = document.createElement('div');
  root = createRoot(container);
  return (...proben: Array<Parameters<typeof Probe>[0]>) =>
    act(() =>
      root!.render(
        createElement(
          QueryClientProvider,
          { client },
          ...proben.map((p, i) => createElement(Probe, { key: i, ...p }))
        )
      )
    );
}

const aufrufeFuer = (elementId: number) =>
  post.mock.calls.filter(([pfad]) => String(pfad).includes(`/elements/${elementId}/page`)).length;

async function warten() {
  await act(async () => {
    await new Promise((r) => setTimeout(r, 20));
  });
}

describe('Server-Tabelle: der eigene Wert lädt nicht neu', () => {
  it('neue eigene Zeilen lösen keine zweite Anfrage aus, ein fremder Wert schon', async () => {
    post.mockResolvedValue({ data: { rows: [], total: 0 } });
    const client = new QueryClient({ defaultOptions: { queries: { retry: false } } });
    container = document.createElement('div');
    root = createRoot(container);
    const zeige = (elements: Record<string, unknown>) =>
      act(() =>
        root!.render(
          createElement(QueryClientProvider, { client }, createElement(Probe, { elements }))
        )
      );

    zeige({ suche: { value: 'a' }, liste: { _type: 'data', rows: [{ id: 1 }] } });
    await warten();
    zeige({ suche: { value: 'a' }, liste: { _type: 'table', rows: [] } });
    await warten();
    zeige({ suche: { value: 'a' }, liste: { _type: 'table', rows: [{ id: 1 }, { id: 2 }] } });
    await warten();
    expect(post).toHaveBeenCalledTimes(1);
    expect((post.mock.calls[0]![1] as { elements: unknown }).elements).toEqual({
      suche: { value: 'a' },
    });

    zeige({ suche: { value: 'b' }, liste: { _type: 'table', rows: [] } });
    await warten();
    expect(post).toHaveBeenCalledTimes(2);
  });

  it('zwei Server-Tabellen: die Zeilen der einen laden die andere nicht nach', async () => {
    post.mockResolvedValue({ data: { rows: [], total: 0 } });
    const zeige = buehne();
    // Table 3 depends on the filter element, table 4 on nothing.
    const seite = (a: unknown[], b: unknown[], suche = 'x') => ({
      suche: { value: suche },
      tabelle_a: { _type: 'table', rows: a },
      tabelle_b: { _type: 'table', rows: b },
    });
    const zeichne = (e: Record<string, unknown>) =>
      zeige(
        { elements: e, refs: { suche: false }, elementId: 3 },
        { elements: e, refs: {}, elementId: 4 }
      );
    zeichne(seite([], []));
    await warten();
    zeichne(seite([{ id: 1 }], []));
    await warten();
    zeichne(seite([{ id: 1 }], [{ id: 9 }]));
    await warten();
    zeichne(seite([{ id: 2 }], [{ id: 8 }]));
    await warten();
    expect([aufrufeFuer(3), aufrufeFuer(4)]).toEqual([1, 1]);
    expect((post.mock.calls[0]![1] as { elements: unknown }).elements).not.toHaveProperty(
      'tabelle_b'
    );
    // The filter changes: only the dependent table loads.
    zeichne(seite([{ id: 2 }], [{ id: 8 }], 'y'));
    await warten();
    expect([aufrufeFuer(3), aufrufeFuer(4)]).toEqual([2, 1]);
  });

  it('eine Tabelle, die an der Auswahl einer anderen hängt, lädt bei neuer Auswahl', async () => {
    post.mockResolvedValue({ data: { rows: [], total: 0 } });
    const zeige = buehne();
    const auswahl = (wert: unknown) => ({
      kopf: { _type: 'table', value: wert, selectedRows: wert ? [wert] : [], rows: [{ id: 1 }] },
    });
    zeige({ elements: auswahl(null), refs: { kopf: false }, elementId: 5 });
    await warten();
    zeige({ elements: auswahl({ id: 1 }), refs: { kopf: false }, elementId: 5 });
    await warten();
    expect(aufrufeFuer(5)).toBe(2);
    expect(
      (post.mock.calls[1]![1] as { elements: { kopf: { value: unknown } } }).elements.kopf.value
    ).toEqual({ id: 1 });
  });
});

describe('Server-Tabelle: welche Felder einer anderen Tabelle mitreisen', () => {
  it('quellenElemente: Pfad mit Feld ⇒ ohne Zeilen, Hülse oder `.rows` ⇒ mit, eigene nie', () => {
    expect(
      quellenElemente(
        { endpoint: '/c?id=${page.elements.kopf.value.id}&q=${page.elements.suche.value}' },
        'liste'
      )
    ).toEqual({ kopf: false, suche: false });
    // Client view of a non-admin: only the shell — which field it is cannot be seen.
    expect(quellenElemente({ dependsOn: ['${page.elements.kopf}'] }, 'liste')).toEqual({
      kopf: true,
    });
    expect(quellenElemente({ body: '${page.elements.kopf.rows}' }, 'liste')).toEqual({
      kopf: true,
    });
    expect(quellenElemente({ q: '${page.elements.liste.value}' }, 'liste')).toEqual({});
  });

  it('Blättern in der Kopf-Tabelle lädt die abhängige nicht nach, eine neue Auswahl schon', async () => {
    post.mockResolvedValue({ data: { rows: [], total: 0 } });
    const zeige = buehne();
    const kopf = (rows: unknown[], wert: unknown) => ({
      kopf: { _type: 'table', value: wert, selectedRows: wert ? [wert] : [], rows },
    });
    zeige({ elements: kopf([{ id: 1 }], null), refs: { kopf: false }, elementId: 8 });
    await warten();
    zeige({ elements: kopf([{ id: 6 }], null), refs: { kopf: false }, elementId: 8 });
    await warten();
    expect(aufrufeFuer(8)).toBe(1);
    zeige({ elements: kopf([{ id: 6 }], { id: 6 }), refs: { kopf: false }, elementId: 8 });
    await warten();
    expect(aufrufeFuer(8)).toBe(2);
    // If the source hangs on the rows (or the field cannot be seen), paging reloads instead.
    zeige({ elements: kopf([{ id: 6 }], { id: 6 }), refs: { kopf: true }, elementId: 9 });
    await warten();
    zeige({ elements: kopf([{ id: 11 }], { id: 6 }), refs: { kopf: true }, elementId: 9 });
    await warten();
    expect(aufrufeFuer(9)).toBe(2);
  });
});

describe('Server-Tabelle: nach dem Nachladen keine veralteten Zeilen', () => {
  it('nach einem Nachladen (Aktion) holt sie die Seite neu, sonst nicht', async () => {
    post.mockResolvedValue({ data: { rows: [], total: 0 } });
    const zeige = buehne();
    const e = { suche: { value: 'a' } };
    zeige({ elements: e, elementId: 6 });
    await warten();
    expect(aufrufeFuer(6)).toBe(1);
    // The page reloads the element (e.g. after “Löschen” (delete)) — afterwards the page must come anew,
    // although the key stayed the same and `staleTime` is 30 s.
    zeige({ elements: e, elementId: 6, imNachladen: true });
    await warten();
    zeige({ elements: e, elementId: 6, imNachladen: false });
    await warten();
    expect(aufrufeFuer(6)).toBe(2);
    // Without reloading: no further fetch.
    zeige({ elements: e, elementId: 6 });
    await warten();
    expect(aufrufeFuer(6)).toBe(2);
  });

  it('Wert ändert sich, das Nachladen kommt erst danach (Entprellung): eine Anfrage', async () => {
    post.mockResolvedValue({ data: { rows: [], total: 0 } });
    const zeige = buehne();
    zeige({ elements: { suche: { value: 'a' } }, elementId: 10 });
    await warten();
    zeige({ elements: { suche: { value: 'b' } }, elementId: 10 });
    await warten();
    zeige({ elements: { suche: { value: 'b' } }, elementId: 10, imNachladen: true });
    await warten();
    zeige({ elements: { suche: { value: 'b' } }, elementId: 10, imNachladen: false });
    await warten();
    expect(aufrufeFuer(10)).toBe(2);
  });

  it('ändert sich mit dem Nachladen ein Wert, bleibt es bei einer Anfrage', async () => {
    post.mockResolvedValue({ data: { rows: [], total: 0 } });
    const zeige = buehne();
    zeige({ elements: { suche: { value: 'a' } }, elementId: 7 });
    await warten();
    zeige({ elements: { suche: { value: 'b' } }, elementId: 7, imNachladen: true });
    await warten();
    zeige({ elements: { suche: { value: 'b' } }, elementId: 7, imNachladen: false });
    await warten();
    expect(aufrufeFuer(7)).toBe(2);
  });
});

type Zeile = { id: number; name: string };
const SPALTEN: DataTableColumn<Zeile>[] = [
  { id: 'id', header: 'id', cell: (r) => r.id, accessor: (r) => r.id },
  {
    id: 'name',
    header: 'name',
    cell: (r) => r.name,
    accessor: (r) => r.name,
    filter: { type: 'text' },
    sortable: true,
  },
];

describe('Server-Tabelle: Filter und Sortierung beginnen auf Seite 1', () => {
  function mount(onServerStateChange: (s: ServerTableState) => void, serverPageResetKey = 'a') {
    container = document.createElement('div');
    document.body.appendChild(container);
    root = createRoot(container);
    zeichne(onServerStateChange, serverPageResetKey);
  }
  function zeichne(onServerStateChange: (s: ServerTableState) => void, serverPageResetKey: string) {
    const data = Array.from({ length: 10 }, (_, i) => ({ id: i + 11, name: `Zeile ${i + 11}` }));
    act(() =>
      root!.render(
        createElement(DataTable<Zeile>, {
          data,
          columns: SPALTEN,
          pagination: true,
          pageSize: 10,
          manualServer: true,
          serverTotal: 60,
          onServerStateChange,
          serverPageResetKey,
        })
      )
    );
  }
  const weiter = () =>
    act(() =>
      (container!.querySelector('[aria-label="table.nextPage"]') as HTMLButtonElement).click()
    );

  it('ein Spaltenfilter auf Seite 2 springt auf Seite 1', () => {
    const meldungen: ServerTableState[] = [];
    mount((s) => meldungen.push(s));
    weiter();
    expect(meldungen.at(-1)?.pageIndex).toBe(1);
    const feld = container!.querySelector('input[placeholder="table.filter"]') as HTMLInputElement;
    act(() => {
      const setter = Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, 'value')!.set!;
      setter.call(feld, 'Zeile 1');
      feld.dispatchEvent(new Event('input', { bubbles: true }));
    });
    expect(meldungen.at(-1)).toMatchObject({
      pageIndex: 0,
      columnFilters: [{ id: 'name', value: 'Zeile 1' }],
    });
  });

  it('eine Sortierung auf Seite 2 springt auf Seite 1', () => {
    const meldungen: ServerTableState[] = [];
    mount((s) => meldungen.push(s));
    weiter();
    expect(meldungen.at(-1)?.pageIndex).toBe(1);
    const kopf = [...container!.querySelectorAll('th')].find((th) =>
      th.textContent?.startsWith('name')
    );
    const knopf = kopf?.querySelector('div') as HTMLElement;
    act(() => knopf.click());
    expect(meldungen.at(-1)?.sorting.length).toBe(1);
    expect(meldungen.at(-1)?.pageIndex).toBe(0);
  });
});

describe('Server-Tabelle: ein anderer Bestand von außen beginnt auf Seite 1', () => {
  const quelle = { type: 'api', dependsOn: ['${page.elements.suche}', '${params.kunde}'] };
  const baum = (elements: Record<string, unknown>, params: Record<string, string> = {}) => ({
    page: { elements },
    params,
  });

  it('der Bezug ändert sich mit dem Filter-Element und dem Parameter — nicht mit anderen Werten', () => {
    const vorher = quellenBezug(quelle, baum({ suche: { value: 'a' } }, { kunde: '1' }), 'liste');
    expect(quellenBezug(quelle, baum({ suche: { value: 'b' } }, { kunde: '1' }), 'liste')).not.toBe(
      vorher
    );
    expect(quellenBezug(quelle, baum({ suche: { value: 'a' } }, { kunde: '2' }), 'liste')).not.toBe(
      vorher
    );
    expect(
      quellenBezug(
        quelle,
        baum(
          { suche: { value: 'a' }, andere: { value: 'x' }, liste: { rows: [{ id: 9 }] } },
          { kunde: '1', fremd: 'y' }
        ),
        'liste'
      )
    ).toBe(vorher);
  });

  it('ein neuer Schlüssel setzt die Seite zurück, derselbe nicht', () => {
    const meldungen: ServerTableState[] = [];
    const melde = (s: ServerTableState) => meldungen.push(s);
    container = document.createElement('div');
    document.body.appendChild(container);
    root = createRoot(container);
    const zeichne = (key: string) =>
      act(() =>
        root!.render(
          createElement(DataTable<Zeile>, {
            data: [{ id: 1, name: 'eins' }],
            columns: SPALTEN,
            pagination: true,
            pageSize: 10,
            manualServer: true,
            serverTotal: 60,
            onServerStateChange: melde,
            serverPageResetKey: key,
          })
        )
      );
    zeichne('a');
    act(() =>
      (container!.querySelector('[aria-label="table.nextPage"]') as HTMLButtonElement).click()
    );
    expect(meldungen.at(-1)?.pageIndex).toBe(1);
    zeichne('a');
    expect(meldungen.at(-1)?.pageIndex).toBe(1);
    zeichne('b');
    expect(meldungen.at(-1)?.pageIndex).toBe(0);
  });
});
