import { describe, it, expect, vi, beforeAll, afterEach } from 'vitest';
import { createElement, act, useState } from 'react';
import { createRoot, type Root } from 'react-dom/client';
import type { ContextTree, PageElement } from '@morfira/types';

/**
 * Column groups (ADR 0203): a heading above several columns that can be collapsed.
 * When collapsed, what carries “bleibt sichtbar” (stays visible) remains — without a choice the first column —, so that the
 * group does not vanish without a trace and its button keeps a place.
 */

vi.mock('react-i18next', () => ({
  useTranslation: () => ({
    t: (key: string, opts?: Record<string, unknown>) =>
      opts && 'title' in opts ? `${key}:${String(opts['title'])}` : key,
    i18n: { language: 'de' },
  }),
}));
vi.mock('@tanstack/react-router', () => ({ useNavigate: () => vi.fn() }));
vi.mock('../lib/api-client.js', () => ({
  api: { get: vi.fn(), post: vi.fn(), put: vi.fn(), delete: vi.fn() },
}));
vi.mock('@tanstack/react-query', () => ({
  useQuery: () => ({ data: undefined, isFetching: false, isError: false }),
  useQueryClient: () => ({ invalidateQueries: vi.fn() }),
}));
vi.mock('../features/page-editor/table-config/use-table-config.js', () => ({
  useTableColumns: () => [
    { field: 'name', title: 'Name' },
    { field: 'strasse', title: 'Straße' },
    { field: 'ort', title: 'Ort' },
    { field: 'telefon', title: 'Telefon' },
  ],
}));

const { resolveColumnGroups, hiddenByGroups, groupRuns } =
  await import('../features/elements/table/column-groups.js');
const { default: TableElement } = await import('../features/elements/table/TableElement.js');
const { PageContextProvider } = await import('../features/page-context/PageContextProvider.js');
const { ReloadContext } = await import('../features/page-viewer/reload-context.js');
const { default: TableColumnGroupsEditor } =
  await import('../features/page-editor/table-config/TableColumnGroupsEditor.js');

describe('Spaltengruppen: die reinen Teile', () => {
  const existing = ['name', 'strasse', 'ort', 'telefon'];

  it('nimmt nur vorhandene Spalten, in Tabellenreihenfolge, und lässt Unbrauchbares weg', () => {
    const groups = resolveColumnGroups(
      [
        { title: 'Anschrift', columns: ['ort', 'strasse', 'gibtsnicht'] },
        { title: '', columns: ['name'] },
        { title: 'Leer', columns: ['gibtsnicht'] },
        'quatsch',
      ],
      existing
    );
    expect(groups).toEqual([
      {
        id: 'Anschrift',
        title: 'Anschrift',
        columns: ['strasse', 'ort'],
        keep: ['strasse'],
        collapsed: false,
      },
    ]);
  });

  it('eine Spalte gehört der ersten Gruppe, die sie nennt; doppelte Titel bleiben getrennt', () => {
    const groups = resolveColumnGroups(
      [
        { title: 'A', columns: ['strasse', 'ort'] },
        { title: 'A', columns: ['ort', 'telefon'] },
      ],
      existing
    );
    expect(groups.map((g) => [g.id, g.columns])).toEqual([
      ['A', ['strasse', 'ort']],
      ['A (2)', ['telefon']],
    ]);
  });

  it('zugeklappt bleibt stehen, was „bleibt sichtbar" trägt', () => {
    const [g] = resolveColumnGroups(
      [{ title: 'Anschrift', columns: ['strasse', 'ort', 'telefon'], keep: ['ort'] }],
      existing
    );
    expect([...hiddenByGroups([g!], new Set(['Anschrift']))]).toEqual(['strasse', 'telefon']);
    expect(hiddenByGroups([g!], new Set())).toEqual(new Set());
  });

  it('teilt die Überschrift, wenn die Spalten nicht nebeneinander stehen', () => {
    const groups = resolveColumnGroups([{ title: 'G', columns: ['name', 'ort'] }], existing);
    expect(groupRuns(existing, groups)).toEqual([
      { groupId: 'G', span: 1 },
      { groupId: null, span: 1 },
      { groupId: 'G', span: 1 },
      { groupId: null, span: 1 },
    ]);
  });
});

const context = {
  params: {},
  page: { PAGE_ID: 1, PAGE_NAME: 'Test', PAGE_SLUG: 'test', elements: {} },
  user: { USERNAME: 'tester', DISPLAY_NAME: 'Tester', USER_ID: '1' },
  app: { APP_ID: 1, APP_NAME: 'Test' },
  sys: {},
  flow: {},
} as unknown as ContextTree;

function table(options: Record<string, unknown>): PageElement {
  return {
    id: 7,
    app_id: 1,
    page_id: 1,
    element_type: 'table',
    ref_name: 'kontakte',
    config: {
      columns: [
        { field: 'name', title: 'Name' },
        { field: 'strasse', title: 'Straße' },
        { field: 'ort', title: 'Ort' },
        { field: 'telefon', title: 'Telefon' },
      ],
      options: { pagination: false, ...options },
    },
    data_source: null,
    sort_order: 1,
    is_active: true,
  } as unknown as PageElement;
}

let container: HTMLDivElement | undefined;
let root: Root | undefined;

beforeAll(() => {
  (globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;
});

afterEach(() => {
  if (root) act(() => root!.unmount());
  container?.remove();
  root = undefined;
  container = undefined;
});

function mount(node: ReturnType<typeof createElement>) {
  const host = document.createElement('div');
  document.body.appendChild(host);
  container = host;
  const r = createRoot(host);
  root = r;
  act(() => r.render(node));
}

function renderTable(options: Record<string, unknown>, layout?: Record<string, unknown>) {
  mount(
    createElement(PageContextProvider, {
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
          element: table(options),
          initialData: [{ name: 'Anna', strasse: 'Weg 1', ort: 'Köln', telefon: '0221' }],
          appId: 1,
          pageId: 1,
          ...(layout !== undefined ? { layout } : {}),
        }),
      }),
    })
  );
}

/** The headings of the column headers, in the order shown. */
const heads = () =>
  [...container!.querySelectorAll('thead tr:not([data-column-groups]) th')].map((th) =>
    th.textContent?.trim()
  );
const groupButton = (title: string) =>
  container!.querySelector<HTMLButtonElement>(`[data-column-group="${title}"] button`);

describe('Spaltengruppen: an der Tabelle', () => {
  const anschrift = { title: 'Anschrift', columns: ['strasse', 'ort', 'telefon'] };

  it('zeigt die Gruppe über ihren Spalten und klappt sie per Knopf zu und auf', () => {
    renderTable({ columnGroups: [anschrift] });
    const zelle = container!.querySelector('[data-column-group="Anschrift"]') as HTMLElement;
    expect(zelle.getAttribute('colspan')).toBe('3');
    expect(heads()).toEqual(['Name', 'Straße', 'Ort', 'Telefon']);

    act(() => groupButton('Anschrift')!.click());
    // Collapsed: the first column stays, behind it how many are hidden.
    expect(heads()).toEqual(['Name', 'Straße']);
    expect(groupButton('Anschrift')!.textContent).toContain('+2');
    expect(groupButton('Anschrift')!.getAttribute('aria-expanded')).toBe('false');

    act(() => groupButton('Anschrift')!.click());
    expect(heads()).toEqual(['Name', 'Straße', 'Ort', 'Telefon']);
  });

  it('„anfangs zugeklappt" und „bleibt sichtbar" gelten beim ersten Anzeigen', () => {
    renderTable({ columnGroups: [{ ...anschrift, keep: ['ort'], collapsed: true }] });
    expect(heads()).toEqual(['Name', 'Ort']);
  });

  it('mit „Layout merken" gilt der gemerkte Zustand vor der Vorgabe', () => {
    renderTable(
      { layoutPersist: true, columnGroups: [{ ...anschrift, collapsed: true }] },
      { collapsedGroups: [] }
    );
    expect(heads()).toEqual(['Name', 'Straße', 'Ort', 'Telefon']);
  });

  it('die Spaltenbreiten tragen die Spalten selbst — nur mit Gruppen', () => {
    renderTable({ columnGroups: [anschrift] });
    expect(container!.querySelectorAll('colgroup col')).toHaveLength(4);
    act(() => root!.unmount());
    container!.remove();
    root = undefined;
    renderTable({});
    expect(container!.querySelector('colgroup')).toBeNull();
    expect(container!.querySelector('[data-column-groups]')).toBeNull();
  });
});

describe('Spaltengruppen: der Editor', () => {
  let latest: unknown;
  function Huelle({ start }: { start: unknown }) {
    const [value, setValue] = useState<unknown>(start);
    latest = value;
    return createElement(TableColumnGroupsEditor, { value, onChange: setValue });
  }
  const box = (group: number, label: string) =>
    [
      ...container!.querySelectorAll<HTMLInputElement>(
        `[data-column-group-editor="${group}"] input[type="checkbox"]`
      ),
    ].find((el) => el.closest('label')?.textContent?.includes(label));

  it('legt eine Gruppe an, wählt Spalten in Tabellenreihenfolge und merkt „bleibt sichtbar"', () => {
    mount(createElement(Huelle, { start: undefined }));
    const add = [...container!.querySelectorAll('button')].find(
      (b) => b.textContent === 'columnGroups.add'
    );
    act(() => add!.click());
    act(() => box(0, 'Ort')!.click());
    act(() => box(0, 'Straße')!.click());
    expect(latest).toEqual([{ title: '', columns: ['strasse', 'ort'] }]);

    const keepOrt = [
      ...container!.querySelectorAll<HTMLInputElement>('[data-column-group-editor="0"] input'),
    ].filter((el) => el.closest('label')?.textContent?.includes('columnGroups.keep'));
    act(() => keepOrt[1]!.click());
    expect(latest).toEqual([{ title: '', columns: ['strasse', 'ort'], keep: ['ort'] }]);
  });

  it('eine Spalte einer anderen Gruppe ist gesperrt und sagt, wo sie steht', () => {
    mount(
      createElement(Huelle, {
        start: [
          { title: 'Anschrift', columns: ['strasse'] },
          { title: 'Kontakt', columns: [] },
        ],
      })
    );
    const strasse = box(1, 'Straße')!;
    expect(strasse.disabled).toBe(true);
    expect(strasse.closest('label')?.textContent).toContain('columnGroups.inOther:Anschrift');
  });

  it('warnt, wenn die Spalten nicht nebeneinander stehen; die letzte Gruppe per ✕ entfernt alles', () => {
    mount(createElement(Huelle, { start: [{ title: 'G', columns: ['name', 'ort'] }] }));
    expect(container!.textContent).toContain('columnGroups.notAdjacent');
    act(() =>
      container!.querySelector<HTMLButtonElement>('button[aria-label="common.delete"]')!.click()
    );
    expect(latest).toBeUndefined();
  });
});
