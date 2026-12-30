import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest';
import { createElement, act } from 'react';
import { createRoot, type Root } from 'react-dom/client';
import { QueryClient, QueryClientProvider } from '@tanstack/react-query';

/**
 * The way out of a finding of the create check, through the UI (ADR 0258).
 *
 * Since ADR 0641 the window of the standard action asks for the missing field itself; the finding is
 * therefore information (`requiredAdded`) — its ways out are the same.
 *
 * The occasion: “Pflichtangaben des Datenmodells sind nicht erfassbar: Nr.” (required fields of the data model
 * cannot be captured) — and whoever read that did not know where to set it. What is checked is what the builder now
 * experiences: the finding names its ways out, one click changes the column in the right place (another field
 * of the panel), the column list expands it, and the link into the data model carries table, field and occasion.
 */

vi.mock('@tanstack/react-router', () => ({
  useParams: () => ({ appSlug: 'buero' }),
}));

const schemas = [
  {
    collection: 'rechnungen',
    keyField: 'nummer',
    fields: [
      { name: 'nummer', label: 'Nr', type: 'number', required: true },
      { name: 'titel', label: 'Titel', type: 'text' },
    ],
    columns: [
      {
        field: 'nummer',
        title: 'Nr',
        filter: { type: 'number' },
        edit: { editable: true, inputType: 'number', required: true, scope: 'create' },
      },
      { field: 'titel', title: 'Titel', edit: { editable: true } },
    ],
  },
];

vi.mock('../lib/api-client.js', () => ({
  api: {
    get: vi.fn((url: string) =>
      Promise.resolve({ data: url.includes('/records/schemas') ? schemas : [] })
    ),
    post: vi.fn(() => Promise.resolve({ data: {} })),
  },
}));

const i18n = (await import('../lib/i18n.js')).default;
// The texts of the occasion are German — the check reads them the way the builder sees them.
await i18n.changeLanguage('de');
const { useEditorStore } = await import('../features/page-editor/editor-store.js');
const { useColumnFocusStore } =
  await import('../features/page-editor/table-config/column-focus-store.js');
const TableEditingEditor = (
  await import('../features/page-editor/table-config/TableEditingEditor.js')
).default;
const TableColumnsEditor = (await import('../features/page-editor/TableColumnsEditor.js')).default;

interface TableConfig {
  columns: Array<Record<string, unknown>>;
  options: { editing: Record<string, unknown> };
}

/** Both editors as in the properties panel: each reads its field from the store and writes there. */
function Panel() {
  const element = useEditorStore((s) => s.elements.find((e) => e.id === 7));
  const updateConfig = useEditorStore((s) => s.updateConfig);
  const config = element?.config as unknown as TableConfig;
  return createElement(
    'div',
    null,
    createElement(TableColumnsEditor, {
      value: config.columns,
      onChange: (v: unknown) => updateConfig(7, { columns: v }),
    }),
    createElement(TableEditingEditor, {
      value: config.options.editing,
      onChange: (v: unknown) => updateConfig(7, { options: { ...config.options, editing: v } }),
    })
  );
}

let root: Root | null = null;
let host: HTMLDivElement | null = null;

beforeEach(() => {
  useColumnFocusStore.setState({ request: null });
  useEditorStore.setState({
    appId: 1,
    selectedElementId: 7,
    elements: [
      {
        id: 7,
        element_type: 'table',
        ref_name: 'liste',
        data_source: { type: 'record', collection: 'rechnungen' },
        config: {
          columns: [{ field: 'titel', title: 'Titel', edit: { editable: true } }],
          options: { editing: { addRow: { mode: 'dialog', builtin: 'record_create' } } },
        },
      },
    ] as never,
  });
});

afterEach(() => {
  act(() => root?.unmount());
  host?.remove();
  root = null;
  host = null;
});

async function render() {
  host = document.createElement('div');
  document.body.appendChild(host);
  const client = new QueryClient({ defaultOptions: { queries: { retry: false } } });
  root = createRoot(host);
  await act(async () => {
    root!.render(createElement(QueryClientProvider, { client }, createElement(Panel)));
  });
  // The data model arrives via a query — wait one tick until the check knows it.
  await act(async () => {
    await new Promise((r) => setTimeout(r, 0));
  });
  return host;
}

const buttonByText = (el: HTMLElement, text: string) =>
  [...el.querySelectorAll('button')].find((b) => b.textContent?.trim() === text);

describe('Befund „das Fenster fragt zusätzlich nach …“ mit Wegen hinaus', () => {
  it('nennt den Befund samt Knopf und Link ins Datenmodell — ohne Vorbelegung beim Schlüssel', async () => {
    const el = await render();
    const issue = el.querySelector('[data-testid="add-row-issue-requiredAdded"]');
    expect(issue?.textContent).toContain('Nr');
    expect(buttonByText(issue as HTMLElement, 'Beim Anlegen erfassen')).toBeDefined();
    expect(buttonByText(issue as HTMLElement, 'Vorbelegung setzen')).toBeUndefined();

    const link = issue?.querySelector('a');
    expect(link?.getAttribute('href')).toBe(
      '/buero/admin/data?tab=database&table=rechnungen&field=nummer&reason=key'
    );
    expect(link?.getAttribute('target')).toBe('_blank');
  });

  it('legt die Spalte per Klick aus der Ableitung an, klappt sie auf — und der Befund ist weg', async () => {
    const el = await render();
    const issue = el.querySelector('[data-testid="add-row-issue-requiredAdded"]') as HTMLElement;
    await act(async () => {
      buttonByText(issue, 'Beim Anlegen erfassen')!.click();
    });
    await act(async () => {
      await new Promise((r) => requestAnimationFrame(() => r(null)));
    });

    const config = useEditorStore.getState().elements[0]?.config as unknown as TableConfig;
    expect(config.columns[1]).toEqual({
      field: 'nummer',
      title: 'Nr',
      filter: { type: 'number' },
      edit: { editable: true, inputType: 'number', required: true, scope: 'create' },
    });
    // The column list has acknowledged the request and expanded the new column.
    expect(useColumnFocusStore.getState().request).toBeNull();
    const card = el.querySelector('[data-column-index="1"]');
    expect(card?.querySelector('[aria-expanded="true"]')).not.toBeNull();
    expect(el.querySelector('[data-testid="add-row-issue-requiredAdded"]')).toBeNull();
  });

  it('erklärt auf Wunsch, wo was einzustellen ist', async () => {
    const el = await render();
    const details = el.querySelector('details');
    expect(details?.textContent).toContain('Vorbelegung beim Anlegen');
    expect(details?.textContent).toContain('Datenmodell');
  });
});
