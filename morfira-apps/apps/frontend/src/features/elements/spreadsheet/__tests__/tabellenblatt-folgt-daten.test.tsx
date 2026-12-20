import { describe, it, expect, vi, beforeAll, afterEach } from 'vitest';
import { act, createElement } from 'react';
import { createRoot, type Root } from 'react-dom/client';
import type { ContextTree, PageElement } from '@morfira/types';

/**
 * The spreadsheet follows its data until someone edits it (README limitation, fixed 2026-12):
 * the data source was taken over only on first display.
 */

vi.mock('react-i18next', () => ({
  useTranslation: () => ({ t: (key: string) => key, i18n: { language: 'de' } }),
  initReactI18next: { type: '3rdParty', init: () => undefined },
}));
vi.mock('@tanstack/react-router', () => ({ useNavigate: () => vi.fn() }));

const { default: SpreadsheetElement } = await import('../SpreadsheetElement.js');
const { PageContextProvider } = await import('../../../page-context/PageContextProvider.js');

beforeAll(() => {
  (globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;
});

let root: Root | undefined;
let container: HTMLDivElement;
afterEach(() => {
  act(() => root?.unmount());
  root = undefined;
  container.remove();
});

const kontext = {
  params: {},
  page: { PAGE_ID: 1, PAGE_NAME: 'P', PAGE_SLUG: 'p', elements: {} },
  user: { USERNAME: 't' },
  app: { APP_ID: 1, APP_NAME: 'A', APP_SLUG: 'a' },
  sys: {},
  flow: {},
} as unknown as ContextTree;

const element = (rows: Record<string, unknown>[]) =>
  ({
    id: 4,
    element_type: 'spreadsheet',
    ref_name: 'blatt',
    config: { rows: 3, cols: 2 },
    data_source: null,
    initialData: rows,
  }) as unknown as PageElement;

const render = (rows: Record<string, unknown>[]) =>
  act(async () =>
    root!.render(
      createElement(PageContextProvider, {
        initialContext: kontext,
        children: createElement(SpreadsheetElement, {
          element: element(rows),
          appId: 1,
          pageId: 1,
        } as never),
      })
    )
  );

const text = () => container.textContent ?? '';

describe('spreadsheet', () => {
  it('takes over new data while nobody edited it', async () => {
    container = document.createElement('div');
    document.body.appendChild(container);
    root = createRoot(container);
    await render([{ name: 'Alt' }]);
    expect(text()).toContain('Alt');

    await render([{ name: 'Neu' }]);
    expect(text()).toContain('Neu');
    expect(text()).not.toContain('Alt');
  });

  it('keeps what someone typed when new data arrives', async () => {
    container = document.createElement('div');
    document.body.appendChild(container);
    root = createRoot(container);
    await render([{ name: 'Alt' }]);

    // Type into the cursor cell (A1) and commit with Enter.
    const grid = container.querySelector<HTMLDivElement>('[tabindex="0"]')!;
    await act(async () => {
      grid.dispatchEvent(new KeyboardEvent('keydown', { key: 'X', bubbles: true }));
    });
    const input = container.querySelector<HTMLInputElement>('td input, input[value="X"]')!;
    expect(input).not.toBeNull();
    await act(async () => {
      input.dispatchEvent(new KeyboardEvent('keydown', { key: 'Enter', bubbles: true }));
    });
    expect(text()).toContain('X');

    await render([{ name: 'Neu' }]);
    expect(text()).toContain('X');
    expect(text()).not.toContain('Neu');
  });
});
