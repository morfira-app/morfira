import { describe, it, expect, vi, beforeAll, afterEach } from 'vitest';
import { createElement, act } from 'react';
import { createRoot, type Root } from 'react-dom/client';
import type { ContextTree, PageElement } from '@morfira/types';

/**
 * ADR 0191 — the tree navigates. Until here it was a pure display ("Klicks lösen keine Aktion
 * aus", clicks trigger no action); in the Knowledge app it therefore stood **next to** a note list
 * that showed the same notes again, just so that one could open one.
 */

const navigateMock = vi.fn();
vi.mock('@tanstack/react-router', () => ({ useNavigate: () => navigateMock }));

const { default: TreeElement, rowKey } = await import('../TreeElement.js');
const { buildTree } = await import('../build-tree.js');
const { PageContextProvider } = await import('../../../page-context/PageContextProvider.js');

const ZEILEN = [
  { id: 'a1', title: 'Urlaubsantrag', folder: 'Personal/Formulare' },
  { id: 'b2', title: 'Lose Notiz', folder: null },
];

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
beforeAll(() => {
  (globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;
});
afterEach(() => {
  act(() => root.unmount());
  container.remove();
  navigateMock.mockReset();
});

function rendere(config: Record<string, unknown>, params: Record<string, string> = {}) {
  const element = {
    id: 9,
    element_type: 'tree',
    ref_name: 'ordnerbaum',
    config: { labelField: 'title', pathField: 'folder', ...config },
    data_source: null,
  } as unknown as PageElement;
  container = document.createElement('div');
  document.body.appendChild(container);
  root = createRoot(container);
  act(() =>
    root.render(
      createElement(PageContextProvider, {
        initialContext: kontext(params),
        children: createElement(TreeElement, {
          element,
          initialData: ZEILEN,
          appId: 1,
          pageId: 1,
        } as never),
      })
    )
  );
  return container;
}

const knopf = (c: HTMLElement, text: string) =>
  [...c.querySelectorAll('button')].find((b) => b.textContent === text);

describe('tree: Navigation', () => {
  it('springt beim Klick auf einen Eintrag an das Ziel aus der Zeile', async () => {
    const c = rendere({ itemUrl: '/${app.APP_SLUG}/notizen?note_id=${row.id}' });
    await act(async () => knopf(c, 'Urlaubsantrag')!.click());
    expect(navigateMock).toHaveBeenCalledWith({ to: '/wissen/notizen?note_id=a1' });
  });

  it('Ordner bleiben Ordner — sie haben keine eigene Zeile und kein Ziel', () => {
    const c = rendere({ itemUrl: '?note_id=${row.id}' });
    expect(knopf(c, 'Personal'), 'Ordner ist kein Sprungziel').toBeUndefined();
    expect(knopf(c, 'Lose Notiz')).toBeDefined();
  });

  it('ohne itemUrl bleibt der Baum eine Darstellung', () => {
    const c = rendere({});
    expect(knopf(c, 'Urlaubsantrag')).toBeUndefined();
  });

  it('hebt den geöffneten Eintrag hervor', () => {
    const c = rendere(
      { itemUrl: '?note_id=${row.id}', currentValue: '${params.note_id}' },
      { note_id: 'b2' }
    );
    expect(knopf(c, 'Lose Notiz')?.getAttribute('aria-current')).toBe('page');
    expect(knopf(c, 'Urlaubsantrag')?.getAttribute('aria-current')).toBeNull();
  });

  it('ohne geöffnete Notiz ist nichts hervorgehoben', () => {
    const c = rendere({ itemUrl: '?note_id=${row.id}', currentValue: '${params.note_id}' });
    expect(c.querySelector('[aria-current]')).toBeNull();
  });
});

describe('buildTree und rowKey', () => {
  it('Eltern-Bezüge tragen ihre Zeile — jeder Knoten ist ein Sprungziel', () => {
    const [wurzel] = buildTree({
      rows: [{ id: 1, name: 'A', parent_id: null }],
      idField: 'id',
      parentField: 'parent_id',
      labelField: 'name',
    });
    expect(wurzel?.row).toEqual({ id: 1, name: 'A', parent_id: null });
    expect(rowKey(wurzel?.row, 'id')).toBe('1');
    expect(rowKey(undefined, 'id')).toBe('');
  });
});
