import { describe, it, expect, vi, beforeAll, afterEach } from 'vitest';
import { createElement, act } from 'react';
import { createRoot, type Root } from 'react-dom/client';
import type { ContextTree, PageElement } from '@morfira/types';

/**
 * A failed save in the table cell says **what** the cause was and what to do
 * (ADR 0266). The live case: In the column “Passwort” (password) (data model: selection) it said “siehe Keepass”
 * instead of “siehe KeePass”. The cell only reported “Speichern fehlgeschlagen” (save failed); only the
 * console knew the reason.
 */

const { t } = vi.hoisted(() => {
  const TEXTE: Record<string, string> = {
    'table.edit.failed': 'Speichern fehlgeschlagen',
    'table.edit.problem.not_an_option': '„{{value}}“ steht nicht in der Auswahlliste.',
    'table.edit.suggestion': 'Meinten Sie „{{value}}“?',
    'table.edit.moreInfo': 'Mehr zum Fehler',
    'errors.code.VALIDATION_FAILED.message': 'Die Eingaben sind noch nicht vollständig gültig.',
    'errors.recordIssue.not_an_option': 'Der Wert steht nicht in der Auswahlliste des Feldes.',
  };
  return {
    t: (key: string, opts?: Record<string, unknown>) =>
      (TEXTE[key] ?? key).replace(/\{\{(\w+)\}\}/g, (_m, k: string) => String(opts?.[k] ?? '')),
  };
});

vi.mock('react-i18next', () => ({
  useTranslation: () => ({ t, i18n: { language: 'de' } }),
  initReactI18next: { type: '3rdParty', init: () => undefined },
}));
vi.mock('@tanstack/react-router', () => ({ useNavigate: () => vi.fn() }));
vi.mock('@tanstack/react-query', () => ({
  useQuery: () => ({ data: undefined, isFetching: false }),
  useQueryClient: () => ({ invalidateQueries: vi.fn() }),
}));
// The real error type stays — the interface recognizes the server's findings by it.
const { post } = vi.hoisted(() => ({ post: vi.fn() }));
vi.mock('../lib/api-client.js', async (original) => ({
  ...(await original<typeof import('../lib/api-client.js')>()),
  api: { get: vi.fn(), post: (...args: unknown[]) => post(...args), delete: vi.fn() },
}));

const { ApiClientError } = await import('../lib/api-client.js');
const { default: TableElement } = await import('../features/elements/table/TableElement.js');
const { PageContextProvider } = await import('../features/page-context/PageContextProvider.js');
const { ReloadContext } = await import('../features/page-viewer/reload-context.js');

const ERLAUBT = ['Standard', 'ohne', 'siehe KeePass'];

/** The server's response since ADR 0266: field, code and allowed values in `details.record`. */
const abgelehnt = () =>
  new ApiClientError(
    {
      code: 'VALIDATION_FAILED',
      message: "passwort: 'siehe Keepass' is not an allowed option",
      details: {
        record: {
          issues: [
            {
              field: 'passwort',
              code: 'not_an_option',
              message: "passwort: 'siehe Keepass' is not an allowed option",
              allowed: ERLAUBT,
            },
          ],
        },
      },
    },
    400
  );

const element = {
  id: 18914,
  app_id: 1,
  page_id: 1,
  element_type: 'table',
  ref_name: 'ip_adressen',
  config: {
    columns: [{ field: 'passwort', title: 'Passwort', edit: { editable: true } }],
    options: { pagination: false, editing: { saveBuiltin: 'record_save_cell' } },
  },
  data_source: { type: 'record', collection: 'ip_adressen' },
  sort_order: 0,
  is_active: true,
} as unknown as PageElement;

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
  post.mockReset();
});

function render() {
  container = document.createElement('div');
  document.body.appendChild(container);
  root = createRoot(container);
  act(() =>
    root.render(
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
            element,
            initialData: [{ record_key: 'r1', passwort: 'Standard' }],
            appId: 1,
            pageId: 1,
          }),
        }),
      })
    )
  );
}

/** Open the cell, type a value, Enter — as in operation. */
async function editAndCommit(value: string) {
  const cell = container.querySelector<HTMLElement>('span[title="table.edit.hint"]')!;
  act(() => {
    cell.dispatchEvent(new MouseEvent('dblclick', { bubbles: true }));
  });
  const input = container.querySelector<HTMLInputElement>('tbody input')!;
  const setValue = Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, 'value')!.set!;
  act(() => {
    setValue.call(input, value);
    input.dispatchEvent(new Event('input', { bubbles: true }));
  });
  await act(async () => {
    input.dispatchEvent(new KeyboardEvent('keydown', { key: 'Enter', bubbles: true }));
  });
}

const panel = () => document.body.querySelector<HTMLElement>('[data-cell-error-panel]');

describe('Speicherfehler in der Zelle', () => {
  it('nennt den Grund statt nur „Speichern fehlgeschlagen"', async () => {
    post.mockRejectedValueOnce(abgelehnt());
    render();
    await editAndCommit('siehe Keepass');
    expect(container.textContent).toContain('„siehe Keepass“ steht nicht in der Auswahlliste.');
    expect(container.textContent).not.toContain('Speichern fehlgeschlagen');
    // The cell stays open — the user corrects instead of starting over.
    expect(container.querySelector('tbody input')).toBeTruthy();
  });

  it('zeigt hinter dem „i" Vorschlag und erlaubte Werte; ein Klick speichert erneut', async () => {
    post.mockRejectedValueOnce(abgelehnt()).mockResolvedValueOnce({ data: {} });
    render();
    await editAndCommit('siehe Keepass');
    expect(panel()).toBeNull();

    const info = container.querySelector<HTMLButtonElement>(
      'button[aria-label="Mehr zum Fehler"]'
    )!;
    act(() => info.click());
    expect(panel()).toBeTruthy();
    const chips = [...panel()!.querySelectorAll('button')].map((b) => b.textContent);
    expect(chips).toEqual(expect.arrayContaining(ERLAUBT));

    const vorschlag = [...panel()!.querySelectorAll('button')].find((b) =>
      b.textContent?.startsWith('Meinten Sie')
    )!;
    expect(vorschlag.textContent).toBe('Meinten Sie „siehe KeePass“?');
    await act(async () => vorschlag.click());

    expect(post).toHaveBeenCalledTimes(2);
    expect(post.mock.calls[1]![1]).toEqual({
      recordKey: 'r1',
      data: { passwort: 'siehe KeePass' },
    });
    expect(panel()).toBeNull();
    expect(container.querySelector('tbody input')).toBeNull();
  });

  it('bleibt beim allgemeinen Satz, wenn der Fehler nichts weiß', async () => {
    post.mockRejectedValueOnce(new Error('Netz weg'));
    render();
    await editAndCommit('ohne');
    expect(container.querySelector('button[aria-label="Mehr zum Fehler"]')).toBeTruthy();
    expect(container.textContent).toContain('errors.generic.message');
  });
});
