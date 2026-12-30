import { describe, it, expect, vi, beforeAll, afterEach } from 'vitest';
import { createElement, act } from 'react';
import { createRoot, type Root } from 'react-dom/client';
import type { ContextTree, PageElement } from '@morfira/types';
import type { PageContextState } from '../features/page-context/page-context-state.js';

/**
 * A required dropdown shows that nothing is chosen yet (ADR 0639).
 *
 * It had no entry for "nothing", so the browser displayed the first option while the value stayed
 * empty: the page said "Autohaus Berger", the server said "customer is missing".
 */

vi.mock('react-i18next', () => ({
  useTranslation: () => ({ t: (key: string) => key, i18n: { language: 'de' } }),
}));
vi.mock('@tanstack/react-query', () => ({ useQuery: () => ({ data: undefined }) }));
vi.mock('../lib/api-client.js', () => ({ api: { post: vi.fn(), get: vi.fn() } }));

const { default: DropdownElement } = await import('../features/elements/input/DropdownElement.js');
const { PageContextProvider } = await import('../features/page-context/PageContextProvider.js');
const { usePageContext } = await import('../features/page-context/use-page-context.js');
const { ReloadContext } = await import('../features/page-viewer/reload-context.js');

const context = {
  params: {},
  page: { PAGE_ID: 1, PAGE_NAME: 'T', PAGE_SLUG: 't', elements: {} },
  user: {},
  app: { APP_ID: 1 },
  sys: {},
  flow: {},
} as unknown as ContextTree;

let container: HTMLDivElement;
let root: Root;
let page: PageContextState;

beforeAll(() => {
  (globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;
});
afterEach(() => {
  act(() => root.unmount());
  container.remove();
});

function Grab() {
  page = usePageContext();
  return null;
}

function render(config: Record<string, unknown>): HTMLSelectElement {
  container = document.createElement('div');
  document.body.appendChild(container);
  root = createRoot(container);
  const element = {
    id: 7,
    app_id: 1,
    page_id: 1,
    element_type: 'dropdown',
    ref_name: 'kunde',
    config: {
      label: 'Kunde',
      staticData: [
        { label: 'Autohaus Berger', value: 'K-1' },
        { label: 'Familie Demir', value: 'K-2' },
      ],
      ...config,
    },
    data_source: null,
    sort_order: 1,
    is_active: true,
  } as unknown as PageElement;
  act(() =>
    root.render(
      createElement(PageContextProvider, {
        initialContext: context,
        children: createElement(
          ReloadContext.Provider,
          { value: { triggerReload: vi.fn(), reloadingIds: new Set<number>() } as never },
          createElement(Grab),
          createElement(DropdownElement, { element, appId: 1, pageId: 1 } as never)
        ),
      })
    )
  );
  return container.querySelector('select')!;
}

const shown = (s: HTMLSelectElement) => s.options[s.selectedIndex]?.textContent;
const choose = (s: HTMLSelectElement, value: string) =>
  act(() => {
    s.value = value;
    s.dispatchEvent(new Event('change', { bubbles: true }));
  });

describe('a required dropdown', () => {
  it('shows its placeholder as long as nothing is chosen, not the first option', () => {
    const select = render({ required: true, placeholder: 'Kunde wählen …' });
    expect(shown(select)).toBe('Kunde wählen …');
    expect(select.options[0]!.disabled).toBe(true);
    expect(page.getTree().page.elements['kunde']?.value).toBe('');
  });

  it('says "please choose" without a placeholder of its own', () => {
    expect(shown(render({ required: true }))).toBe('dropdown.chooseOption');
  });

  it('accepts the first option and then offers no way back to nothing', () => {
    const select = render({ required: true });
    choose(select, 'K-1');
    expect(page.getTree().page.elements['kunde']?.value).toBe('K-1');
    expect([...select.options].map((o) => o.value)).toEqual(['K-1', 'K-2']);
  });

  it('with a default value it shows that one from the start', () => {
    const select = render({ required: true, defaultValue: 'K-2' });
    expect(shown(select)).toBe('Familie Demir');
    expect(select.options).toHaveLength(2);
  });
});

describe('an optional dropdown', () => {
  it('keeps its selectable empty entry', () => {
    const select = render({ placeholder: 'Alle Kunden' });
    expect(shown(select)).toBe('Alle Kunden');
    expect(select.options[0]!.disabled).toBe(false);
  });
});
