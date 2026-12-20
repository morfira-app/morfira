import { describe, it, expect, afterEach, vi, beforeEach } from 'vitest';
import { createElement, act } from 'react';
import { createRoot, type Root } from 'react-dom/client';
import { QueryClient, QueryClientProvider } from '@tanstack/react-query';

/**
 * GUARD of the SQL pop-up (ADR 0205): source and dialect in the header bar, three views, and the
 * chosen source arrives at the caller with “Übernehmen” (Accept). The datasheet asks via
 * `test-data-source` **with** the chosen connection — not via the connection-blind `test-query`.
 */

(globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;

vi.mock('react-i18next', () => ({
  useTranslation: () => ({ t: (key: string) => key }),
}));

const post = vi.fn();
// The app list delivers the app's schema (ADR 0210) — the schema choice presets it (ADR 0215).
const get = vi.fn(async () => ({ data: [{ id: 7, slug: 'kunden', dbSchema: 'kunden' }] }));
vi.mock('../../../lib/api-client.js', () => ({ api: { post, get } }));

// Introspection per source: locally the platform with the app schema, the connection with `dbo`/`public`.
const tbl = (schema: string, name: string) => ({
  schema,
  name,
  columns: [{ name: 'id', dataType: 'int' }],
});
vi.mock('../use-schema.js', () => ({
  useSchema: (_appId: number, connectorId?: number) => ({
    data: connectorId
      ? { tables: [tbl('dbo', 'artikel'), tbl('public', 'kunde')] }
      : { tables: [tbl('app', 'application'), tbl('kunden', 'auftraege')] },
  }),
}));

// The field itself is checked elsewhere — here what counts is what the pop-up passes to it.
const fieldProps = vi.fn();
vi.mock('../SqlField.js', () => ({
  default: (props: Record<string, unknown>) => {
    fieldProps(props);
    return createElement('div', { 'data-testid': 'field' }, String(props['mode']));
  },
}));
vi.mock('../SqlResult.js', () => ({
  default: ({ result }: { result: { rows: unknown[] } | null }) =>
    createElement('div', { 'data-testid': 'result' }, String(result?.rows.length ?? 'none')),
}));

const { default: SqlEditorModal } = await import('../SqlEditorModal.js');

const CONNECTIONS = [
  { id: 3, name: 'Warenwirtschaft', type: 'mssql' as const },
  { id: 4, name: 'Dienst', type: 'remote' as const, config: { dialect: 'mysql' as const } },
];

let root: Root | null = null;
let host: HTMLDivElement | null = null;

beforeEach(() => {
  post.mockReset();
  fieldProps.mockReset();
});
afterEach(() => {
  act(() => root?.unmount());
  host?.remove();
  root = null;
  host = null;
});

function mount(extra: Record<string, unknown> = {}) {
  const onApply = vi.fn();
  host = document.createElement('div');
  document.body.appendChild(host);
  root = createRoot(host);
  const client = new QueryClient({ defaultOptions: { queries: { retry: false } } });
  act(() =>
    root!.render(
      createElement(
        QueryClientProvider,
        { client },
        createElement(SqlEditorModal, {
          appId: 7,
          pageId: 11,
          initialValue: 'SELECT * FROM artikel',
          connections: CONNECTIONS,
          onApply,
          onClose: vi.fn(),
          ...extra,
        })
      )
    )
  );
  const el = host;
  const button = (label: string) =>
    [...el.querySelectorAll('button')].find((b) => b.textContent === label) as HTMLButtonElement;
  const select = el.querySelector('select') as HTMLSelectElement;
  const choose = (value: string) =>
    act(() => {
      select.value = value;
      select.dispatchEvent(new Event('change', { bubbles: true }));
    });
  return { onApply, el, button, choose };
}

describe('SqlEditorModal — Quelle, Dialekt, Ansichten', () => {
  it('zeigt den Dialekt der gewählten Quelle — bei remote aus der Konfiguration', () => {
    const p = mount();
    expect(p.el.textContent).toContain('PostgreSQL');
    p.choose('3');
    expect(p.el.textContent).toContain('SQL Server (T-SQL)');
    expect(fieldProps.mock.lastCall?.[0]).toMatchObject({ connectorType: 'mssql', connectorId: 3 });
    p.choose('4');
    expect(p.el.textContent).toContain('MySQL');
    expect(fieldProps.mock.lastCall?.[0]).toMatchObject({ connectorType: 'mysql', connectorId: 4 });
  });

  it('gibt die gewählte Quelle mit „Übernehmen" zurück', () => {
    const p = mount({ connectorId: 3 });
    p.choose('');
    act(() => p.button('sql.apply').click());
    expect(p.onApply).toHaveBeenCalledWith('SELECT * FROM artikel', undefined, undefined);
    p.choose('4');
    act(() => p.button('sql.apply').click());
    expect(p.onApply).toHaveBeenLastCalledWith('SELECT * FROM artikel', undefined, 4);
  });

  it('steuert das Feld über die Reiter Entwurf und SQL', () => {
    const p = mount();
    expect(p.el.querySelector('[data-testid="field"]')?.textContent).toBe('text');
    act(() => p.button('sql.tabs.design').click());
    expect(p.el.querySelector('[data-testid="field"]')?.textContent).toBe('visual');
  });

  it('führt das Datenblatt über test-data-source mit der gewählten Verbindung aus', async () => {
    post.mockResolvedValue({
      data: { columns: ['nr'], rows: [{ nr: 1 }, { nr: 2 }], pending: false },
    });
    const p = mount();
    p.choose('3');
    await act(async () => p.button('sql.tabs.sheet').click());
    expect(post).toHaveBeenCalledWith('/api/admin/test-data-source', {
      appId: 7,
      pageId: 11,
      dataSource: { type: 'sql', query: 'SELECT * FROM artikel', connectionId: 3 },
      params: {},
      elements: {},
    });
    expect(p.el.querySelector('[data-testid="result"]')?.textContent).toBe('2');
  });

  it('ohne Verbindungsliste: keine Quellenwahl, Dialekt aus der Vorgabe, nur SQL ohne Entwurf', () => {
    const p = mount({ connections: undefined, connectorType: 'mysql', allowVisual: false });
    // No source selection (the schema selection stays, ADR 0215).
    expect(p.el.querySelector('select:not([data-testid="sql-schema-select"])')).toBeNull();
    expect(p.el.textContent).toContain('MySQL');
    expect(p.el.querySelector('[role="tablist"]')).toBeNull();
  });

  it('belegt das Schema der App vor, lässt es wählen und wechselt mit der Quelle (ADR 0215)', async () => {
    const p = mount();
    // Let the app list load (query + resolution).
    for (let i = 0; i < 3; i++) await act(async () => await new Promise((r) => setTimeout(r, 0)));
    const schemaSelect = () =>
      p.el.querySelector('[data-testid="sql-schema-select"]') as HTMLSelectElement;
    expect(schemaSelect().value).toBe('kunden');
    expect(fieldProps.mock.lastCall?.[0]).toMatchObject({ defaultSchema: 'kunden' });
    expect(schemaSelect().textContent).toContain('kunden (sql.ownSchema)');

    act(() => {
      schemaSelect().value = 'app';
      schemaSelect().dispatchEvent(new Event('change', { bubbles: true }));
    });
    expect(fieldProps.mock.lastCall?.[0]).toMatchObject({ defaultSchema: 'app' });

    // Connection chosen: its schemas — the own choice does not exist there, `public` applies.
    p.choose('3');
    expect(schemaSelect().value).toBe('public');
    expect(fieldProps.mock.lastCall?.[0]).toMatchObject({
      defaultSchema: 'public',
      connectorId: 3,
    });
  });
});
