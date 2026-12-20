import { describe, it, expect, afterEach, vi, beforeEach } from 'vitest';
import { createElement, act } from 'react';
import { createRoot, type Root } from 'react-dom/client';
import { QueryClient, QueryClientProvider } from '@tanstack/react-query';

/**
 * GUARD “Als Abfrage speichern” (Save as query) (ADR 0219): the button stands only for the local
 * source and not in the `write` step; saving is done via PUT with name and SQL; if other queries
 * depend on it, the dialog asks (adapt/remove) and sends the choice along in the second attempt.
 */

(globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;

vi.mock('react-i18next', () => ({
  useTranslation: () => ({ t: (key: string) => key }),
}));

const put = vi.fn();
const get = vi.fn(async (path: string) =>
  path.endsWith('/saved-queries')
    ? { data: [{ name: 'bestand', sql: 'SELECT 1', aktiv: true }] }
    : { data: [{ id: 7, slug: 'kino', dbSchema: 'kino' }] }
);
// The real error class would drag the i18n setup along — one built the same way suffices for `instanceof`.
const { FakeApiError } = vi.hoisted(() => ({
  FakeApiError: class extends Error {
    constructor(
      error: { code?: string; message: string; details?: unknown },
      readonly status: number
    ) {
      super(error.message);
      this.details = error.details;
    }
    readonly details: unknown;
  },
}));
vi.mock('../../../lib/api-client.js', () => ({
  ApiClientError: FakeApiError,
  api: { get, put, post: vi.fn() },
}));
vi.mock('../use-schema.js', () => ({
  useSchema: () => ({ data: { tables: [] } }),
}));
vi.mock('../SqlField.js', () => ({ default: () => createElement('div') }));

const { default: SqlEditorModal } = await import('../SqlEditorModal.js');

let root: Root | null = null;
let host: HTMLDivElement | null = null;

beforeEach(() => put.mockReset());
afterEach(() => {
  act(() => root?.unmount());
  host?.remove();
  root = null;
  host = null;
});

function mount(extra: Record<string, unknown> = {}) {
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
          initialValue: "SELECT * FROM filme WHERE disk = 'BluRay'",
          onApply: vi.fn(),
          onClose: vi.fn(),
          ...extra,
        })
      )
    )
  );
  const el = host;
  const byTestId = (id: string) => el.querySelector(`[data-testid="${id}"]`) as HTMLElement | null;
  const type = (id: string, value: string) =>
    act(() => {
      const input = byTestId(id) as HTMLInputElement;
      const setter = Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, 'value')!.set!;
      setter.call(input, value);
      input.dispatchEvent(new Event('input', { bubbles: true }));
    });
  return { el, byTestId, type };
}

const flush = async () => {
  for (let i = 0; i < 3; i++) await act(async () => await new Promise((r) => setTimeout(r, 0)));
};

describe('SqlEditorModal — Als Abfrage speichern', () => {
  it('bietet den Knopf nur für die lokale Quelle und nicht, wo er abgeschaltet ist', () => {
    expect(mount().byTestId('sql-save-as-query')).not.toBeNull();
    act(() => root?.unmount());
    expect(mount({ connectorId: 3 }).byTestId('sql-save-as-query')).toBeNull();
    act(() => root?.unmount());
    expect(mount({ allowSaveQuery: false }).byTestId('sql-save-as-query')).toBeNull();
  });

  it('speichert Name, Beschreibung und SQL per PUT', async () => {
    put.mockResolvedValue({ data: { name: 'blurays', created: true } });
    const p = mount();
    act(() => p.byTestId('sql-save-as-query')!.click());
    p.type('save-query-name', 'blurays');
    await act(async () => p.byTestId('save-query-submit')!.click());
    expect(put).toHaveBeenCalledWith('/api/admin/apps/7/saved-queries/blurays', {
      sql: "SELECT * FROM filme WHERE disk = 'BluRay'",
    });
    await flush();
    expect(p.el.textContent).toContain('savedQueries.save.done');
  });

  it('sperrt ungültige Namen und ${…}-Platzhalter', async () => {
    const p = mount({ initialValue: 'SELECT * FROM filme WHERE nr = ${params.nr}' });
    act(() => p.byTestId('sql-save-as-query')!.click());
    p.type('save-query-name', 'gut');
    expect((p.byTestId('save-query-submit') as HTMLButtonElement).disabled).toBe(true);
    expect(p.el.textContent).toContain('savedQueries.save.noTokens');
    act(() => root?.unmount());

    const q = mount();
    act(() => q.byTestId('sql-save-as-query')!.click());
    q.type('save-query-name', '9falsch');
    expect((q.byTestId('save-query-submit') as HTMLButtonElement).disabled).toBe(true);
    expect(q.el.textContent).toContain('savedQueries.save.nameRule');
  });

  it('warnt, wenn der Name eine vorhandene Abfrage ersetzt', async () => {
    const p = mount();
    act(() => p.byTestId('sql-save-as-query')!.click());
    await flush();
    p.type('save-query-name', 'bestand');
    expect(p.el.textContent).toContain('savedQueries.save.overwrites');
  });

  it('fragt bei abhängigen Abfragen nach und schickt die Wahl mit', async () => {
    put
      .mockRejectedValueOnce(
        new FakeApiError(
          {
            code: 'CONFLICT',
            message: 'depends',
            details: { dependentQueries: [{ schema: 'kino', name: 'kinder' }], choose: ['drop'] },
          },
          409
        )
      )
      .mockResolvedValueOnce({ data: { name: 'blurays', created: false } });
    const p = mount();
    act(() => p.byTestId('sql-save-as-query')!.click());
    p.type('save-query-name', 'blurays');
    await act(async () => p.byTestId('save-query-submit')!.click());
    await flush();
    const dialog = p.byTestId('dependent-queries-dialog');
    expect(dialog?.textContent).toContain('kino.kinder');
    // Only “entfernen” (remove) is offered — “anpassen” (adapt) no longer fit.
    const buttons = [...dialog!.querySelectorAll('button')].map((b) => b.textContent);
    expect(buttons).toEqual(['common.cancel', 'savedQueries.dependents.drop']);
    await act(async () =>
      [...dialog!.querySelectorAll('button')]
        .find((b) => b.textContent === 'savedQueries.dependents.drop')!
        .click()
    );
    expect(put).toHaveBeenLastCalledWith('/api/admin/apps/7/saved-queries/blurays', {
      sql: "SELECT * FROM filme WHERE disk = 'BluRay'",
      dependentQueries: 'drop',
    });
  });
});
