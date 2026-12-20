import { describe, it, expect, vi, beforeAll, beforeEach, afterEach } from 'vitest';
import { createElement, act } from 'react';
import { createRoot, type Root } from 'react-dom/client';

/**
 * The bar for several pages (ADR 0504): moving sends the chosen target, trash asks
 * through the one confirmation prompt and sends only after the yes; what the server rejects stands below
 * the bar afterwards, and only what is done is reported.
 */

vi.mock('react-i18next', () => ({
  useTranslation: () => ({ t: (key: string) => key, i18n: { language: 'de' } }),
}));
const postMock = vi.fn();
vi.mock('../../../../lib/api-client.js', () => ({
  api: { get: vi.fn(), post: postMock, put: vi.fn(), patch: vi.fn(), delete: vi.fn() },
  ApiClientError: class extends Error {},
}));

const { default: NotebookBulkBar } = await import('../NotebookBulkBar.js');
const { ConfirmProvider } = await import('../../../shared/ConfirmProvider.js');

beforeAll(() => {
  (globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;
});

let container: HTMLElement;
let root: Root;
const onDone = vi.fn();
const nbRef = { appId: 3, pageId: 9, elementId: 5 };

async function zeige(selected: string[]) {
  container = document.createElement('div');
  document.body.appendChild(container);
  root = createRoot(container);
  await act(async () => {
    root.render(
      createElement(
        ConfirmProvider,
        null,
        createElement(NotebookBulkBar, {
          nbRef,
          selected,
          total: 3,
          sections: ['Archiv', 'Kunden/Meier'],
          onSelectAll: vi.fn(),
          onClear: vi.fn(),
          onDone,
        })
      )
    );
  });
}

async function klick(el: Element | null | undefined) {
  if (!el) throw new Error('Element fehlt');
  await act(async () => {
    (el as HTMLElement).click();
    await new Promise((r) => setTimeout(r, 0));
  });
}

const knopf = (text: string) =>
  [...document.querySelectorAll('button')].find((b) => b.textContent === text);

beforeEach(() => {
  postMock.mockReset();
  onDone.mockReset();
});
afterEach(() => {
  act(() => root.unmount());
  container.remove();
});

describe('Leiste für mehrere Seiten', () => {
  it('verschieben schickt das gewählte Ziel und meldet nur Erledigtes', async () => {
    postMock.mockResolvedValue({
      data: { done: ['a'], failed: [{ id: 'b', title: 'B', code: 'FORBIDDEN', message: 'nein' }] },
    });
    await zeige(['a', 'b']);
    await klick(knopf('notebook.bulkMove'));
    const select = document.querySelector('select')!;
    await act(async () => {
      select.value = 'Kunden/Meier';
      select.dispatchEvent(new Event('change', { bubbles: true }));
    });
    await klick(knopf('notebook.bulkApply'));
    expect(postMock).toHaveBeenCalledWith('/api/apps/3/knowledge/notebook/bulk', {
      pageId: 9,
      elementId: 5,
      ids: ['a', 'b'],
      action: 'move',
      folder: 'Kunden/Meier',
    });
    expect(onDone).toHaveBeenCalledWith(['a']);
    expect(container.textContent).toContain('B: nein');
  });

  it('der Papierkorb fragt erst und sendet erst nach dem Ja', async () => {
    postMock.mockResolvedValue({ data: { done: ['a'], failed: [] } });
    await zeige(['a']);
    await klick(document.querySelector('[data-testid="notebook-bulk-delete"]'));
    const dialog = document.querySelector('[role="dialog"]');
    expect(dialog).not.toBeNull();
    expect(postMock).not.toHaveBeenCalled();
    const ja = [...(dialog?.querySelectorAll('button') ?? [])].find(
      (b) => b.textContent === 'notebook.bulkDelete'
    );
    await klick(ja);
    expect(postMock.mock.calls[0]![1]).toMatchObject({ ids: ['a'], action: 'delete' });
  });

  it('ohne Auswahl bietet sie nichts an', async () => {
    await zeige([]);
    expect((knopf('notebook.bulkMove') as HTMLButtonElement).disabled).toBe(true);
  });
});
