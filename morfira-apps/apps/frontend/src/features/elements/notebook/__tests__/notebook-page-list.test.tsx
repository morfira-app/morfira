import { describe, it, expect, vi, beforeAll, afterEach } from 'vitest';
import { createElement, act } from 'react';
import { createRoot, type Root } from 'react-dom/client';
import type { NotebookEntry } from '../notebook-model.js';

/**
 * The page list (ADR 0524): Tab and Shift+Tab indent and outdent a page together with its subpages —
 * if that is not possible, Tab stays with the focus change; arrow left/right and the arrow on the row
 * collapse and expand subpages; collapsed, the row shows how many lie below it.
 */

vi.mock('react-i18next', () => ({
  useTranslation: () => ({
    t: (key: string, o?: { count?: number }) => (o?.count !== undefined ? `${key}:${o.count}` : key),
    i18n: { language: 'de' },
  }),
}));

const { default: NotebookPageList } = await import('../NotebookPageList.js');

beforeAll(() => {
  (globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;
});

const s = (id: string, indent = 0): NotebookEntry => ({
  id,
  title: id,
  folder: 'P',
  visibility: 'shared',
  owner: null,
  updatedAt: null,
  indent,
});
const seiten = [s('A'), s('A1', 1), s('A1a', 2), s('B')];

let container: HTMLElement;
let root: Root;
const onOrder = vi.fn();
const onCollapse = vi.fn();

async function zeige(
  collapsed: string[] = [],
  canOrder = true,
  gezogen: { art: 'page'; id: string } | null = null
) {
  container = document.createElement('div');
  document.body.appendChild(container);
  root = createRoot(container);
  await act(async () => {
    root.render(
      createElement(NotebookPageList, {
        pages: seiten,
        openId: null,
        loading: false,
        selection: null,
        onToggleSelect: vi.fn(),
        onOpen: vi.fn(),
        canOrder,
        collapsed: new Set(collapsed),
        onCollapse,
        gezogen,
        ziel: null,
        onZiel: vi.fn(),
        onDragStart: () => vi.fn(),
        onDragEnd: vi.fn(),
        onOrder,
      })
    );
  });
}

const zeileVon = (id: string) =>
  container.querySelector<HTMLButtonElement>(`[data-page="${id}"]`) ?? undefined;

function taste(el: HTMLElement | undefined, key: string, shiftKey = false) {
  if (!el) throw new Error('Zeile fehlt');
  const ev = new KeyboardEvent('keydown', { key, shiftKey, bubbles: true, cancelable: true });
  act(() => {
    el.dispatchEvent(ev);
  });
  return ev.defaultPrevented;
}

afterEach(() => {
  act(() => root.unmount());
  container.remove();
  onOrder.mockReset();
  onCollapse.mockReset();
});

describe('NotebookPageList (ADR 0524)', () => {
  it('Tab rückt die Seite samt Unterseiten ein, Umschalt+Tab aus', async () => {
    await zeige();
    expect(taste(zeileVon('B'), 'Tab')).toBe(true);
    expect(onOrder).toHaveBeenLastCalledWith([
      { id: 'A', indent: 0 },
      { id: 'A1', indent: 1 },
      { id: 'A1a', indent: 2 },
      { id: 'B', indent: 1 },
    ]);
    expect(taste(zeileVon('A1'), 'Tab', true)).toBe(true);
    expect(onOrder).toHaveBeenLastCalledWith([
      { id: 'A', indent: 0 },
      { id: 'A1', indent: 0 },
      { id: 'A1a', indent: 1 },
      { id: 'B', indent: 0 },
    ]);
  });

  it('geht es nicht, wandert der Fokus wie üblich — und ohne Ordnungsrecht nie', async () => {
    await zeige();
    expect(taste(zeileVon('A'), 'Tab')).toBe(false); // the first page
    expect(taste(zeileVon('B'), 'Tab', true)).toBe(false); // already at the top
    expect(onOrder).not.toHaveBeenCalled();
    act(() => root.unmount());
    container.remove();
    await zeige([], false);
    expect(taste(zeileVon('B'), 'Tab')).toBe(false);
    expect(onOrder).not.toHaveBeenCalled();
  });

  it('zugeklappt verdeckt die Unterseiten und nennt ihre Zahl; Pfeiltasten klappen', async () => {
    await zeige(['A']);
    expect(zeileVon('A1')).toBeUndefined();
    expect(zeileVon('B')).toBeDefined();
    expect(zeileVon('A')!.textContent).toContain('+2');
    expect(zeileVon('A')!.getAttribute('aria-expanded')).toBe('false');
    expect(taste(zeileVon('A'), 'ArrowRight')).toBe(true);
    expect(onCollapse).toHaveBeenLastCalledWith('A', false);
    // B has no subpages: no arrow, the key stays with the browser.
    expect(taste(zeileVon('B'), 'ArrowRight')).toBe(false);
  });

  it('Ablegen nimmt die Stelle aus der Maus, nicht aus dem zuletzt gezeichneten Ziel', async () => {
    // Walkthrough phase B: a drop directly after the last `dragover` still saw the previous position
    // (here: none) and did nothing. jsdom measures every row with height 0 — that is “inside”.
    await zeige([], true, { art: 'page', id: 'B' });
    const zeileA = zeileVon('A')!.closest('li')!;
    act(() => {
      zeileA.dispatchEvent(new Event('drop', { bubbles: true, cancelable: true }));
    });
    expect(onOrder).toHaveBeenLastCalledWith([
      { id: 'A', indent: 0 },
      { id: 'B', indent: 1 },
      { id: 'A1', indent: 1 },
      { id: 'A1a', indent: 2 },
    ]);
  });

  it('der Pfeil an der Zeile klappt zu', async () => {
    await zeige();
    const pfeil = container.querySelector<HTMLButtonElement>('[aria-label="notebook.collapse"]');
    act(() => pfeil!.click());
    expect(onCollapse).toHaveBeenLastCalledWith('A', true);
  });
});
