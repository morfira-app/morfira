import { describe, it, expect, vi, beforeAll, afterEach } from 'vitest';
import { createElement, act } from 'react';
import { createRoot, type Root } from 'react-dom/client';
import type { ContextTree, PageElement } from '@morfira/types';

/**
 * ADR 0225 — a dialog opened by a page parameter (`openIfParam`) removes it from the address on
 * closing. If it stayed, the same row did not open it a second time (no new edge),
 * and a reload brought back the dialog just closed.
 */

const navigateMock = vi.fn();
vi.mock('@tanstack/react-router', () => ({ useNavigate: () => navigateMock }));

const { default: DialogElement } = await import('../DialogElement.js');
const { PageContextProvider } = await import('../../../page-context/PageContextProvider.js');
const { ReloadContext } = await import('../../../page-viewer/reload-context.js');

function kontext(params: Record<string, string>): ContextTree {
  return {
    params,
    page: { PAGE_ID: 1, PAGE_NAME: 'Notizen', PAGE_SLUG: 'notizen', elements: {} },
    user: { USERNAME: 't' },
    app: { APP_ID: 1, APP_NAME: 'Wissen', APP_SLUG: 'wissen' },
    sys: {},
    flow: {},
  } as unknown as ContextTree;
}

let container: HTMLDivElement;
let root: Root;
let baum: (params: Record<string, string>) => void = () => {};
beforeAll(() => {
  (globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;
});
afterEach(() => {
  act(() => root.unmount());
  container.remove();
  navigateMock.mockReset();
});

function rendere(params: Record<string, string>) {
  const element = {
    id: 16,
    element_type: 'dialog',
    ref_name: 'fassung_dialog',
    config: { title: 'Frühere Fassung', variant: 'drawer', openIfParam: 'version', children: [] },
    data_source: null,
  } as unknown as PageElement;
  const reload = {
    liveData: {},
    reloadingIds: new Set<number>(),
    elementErrors: {},
    triggerReload: () => {},
    triggerReloadMany: () => {},
    reloadAll: () => {},
  };
  container = document.createElement('div');
  document.body.appendChild(container);
  root = createRoot(container);
  baum = (p: Record<string, string>) =>
    root.render(
      createElement(PageContextProvider, {
        initialContext: kontext(p),
        children: createElement(ReloadContext.Provider, {
          value: reload,
          children: createElement(DialogElement, {
            element,
            initialData: [],
            appId: 1,
            pageId: 1,
          } as never),
        }),
      })
    );
  act(() => baum(params));
  return container;
}

describe('dialog: openIfParam', () => {
  it('öffnet bei gesetztem Parameter und nimmt ihn beim Schließen aus der Adresse', async () => {
    window.history.replaceState(null, '', '/wissen/notizen?note_id=n1&version=3');
    const c = rendere({ note_id: 'n1', version: '3' });
    expect(c.querySelector('[role="dialog"]')).not.toBeNull();
    const schliessen = c.querySelector('[role="dialog"] button') as HTMLButtonElement;
    await act(async () => schliessen.click());
    expect(c.querySelector('[role="dialog"]')).toBeNull();
    expect(navigateMock).toHaveBeenCalledTimes(1);
    // Raw via the path (ADR 0136), without the parameter, without a new history entry.
    expect(navigateMock).toHaveBeenCalledWith({
      to: '/wissen/notizen?note_id=n1',
      replace: true,
      resetScroll: false,
    });
  });

  it('lässt die Adresse in Ruhe, wenn der Parameter nicht gesetzt war', async () => {
    const c = rendere({ note_id: 'n1' });
    expect(c.querySelector('[role="dialog"]')).toBeNull();
    expect(navigateMock).not.toHaveBeenCalled();
  });

  it('geht zu, wenn der Parameter aus der Adresse verschwindet', async () => {
    window.history.replaceState(null, '', '/wissen/notizen?note_id=n1&version=3');
    const c = rendere({ note_id: 'n1', version: '3' });
    expect(c.querySelector('[role="dialog"]')).not.toBeNull();
    // The same page, new address without `version` (e.g. `successUrl: "?version="`).
    await act(async () => baum({ note_id: 'n1' }));
    expect(c.querySelector('[role="dialog"]')).toBeNull();
    expect(navigateMock).not.toHaveBeenCalled();
  });
});
