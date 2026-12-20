import { describe, it, expect, vi, beforeAll, afterEach } from 'vitest';
import { createElement, act, type ReactElement } from 'react';
import { createRoot, type Root } from 'react-dom/client';
import type { NotebookEntry } from '../notebook-model.js';
import { abschnittBefehle, seitenBefehle, type SeitenLage } from '../notebook-menu-model.js';

/**
 * Operating the notebook (ADR 0529): context menu (right-click, menu key, keyboard in the menu),
 * undo after moving (E1), icons and colors (E2, 5), new tab (E4), drop line with target
 * (E5) — and the refresh hint that takes up no space (ADR 0528).
 */

vi.mock('react-i18next', () => ({
  useTranslation: () => ({
    t: (key: string, o?: Record<string, unknown>) =>
      o?.['name'] !== undefined ? `${key}:${String(o['name'])}` : key,
    i18n: { language: 'de' },
  }),
  // NotebookUndo now reaches lib/i18n.ts through lib/api-error-text.ts.
  initReactI18next: { type: '3rdParty', init: () => undefined },
}));

const { default: NotebookContextMenu } = await import('../NotebookContextMenu.js');
const { default: NotebookPageList } = await import('../NotebookPageList.js');
const { default: NotebookUndo, RUECKWEG_MS } = await import('../NotebookUndo.js');
const { NotizZeichen } = await import('../notebook-style.js');
const { default: RefreshHint } = await import('../../../page-viewer/RefreshHint.js');

beforeAll(() => {
  (globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;
});

let container: HTMLElement;
let root: Root | null = null;
async function zeige(el: ReactElement) {
  container = document.createElement('div');
  document.body.appendChild(container);
  root = createRoot(container);
  await act(async () => root!.render(el));
}
afterEach(() => {
  if (root) act(() => root!.unmount());
  root = null;
  container?.remove();
  vi.useRealTimers();
  vi.restoreAllMocks();
});

const lage: SeitenLage = {
  schreiben: true,
  ordnen: true,
  verschieben: true,
  hoch: true,
  runter: false,
  einruecken: true,
  ausruecken: false,
  unterseiten: 0,
  favorit: false,
  privat: false,
};
const zu = { auf: false, zu: false };

describe('welche Befehle das Menü anbietet', () => {
  it('nur Mögliches, ohne Trennlinie am Rand oder doppelt', () => {
    const b = seitenBefehle(lage, zu);
    expect(b).toContain('up');
    expect(b).not.toContain('down');
    expect(b).toContain('indent');
    expect(b).not.toContain('outdent');
    expect(b).not.toContain('trashBlock');
    expect(b[0]).not.toBe('|');
    expect(b.at(-1)).not.toBe('|');
    expect(b.join(',')).not.toContain('|,|');
  });

  it('ohne Schreibrecht kein Anlegen, Umbenennen, Icon, Teilen oder Papierkorb', () => {
    const b = seitenBefehle({ ...lage, schreiben: false, ordnen: false }, zu);
    for (const x of ['newSubpage', 'rename', 'icon', 'visibility', 'trash', 'moveTo', 'up'])
      expect(b).not.toContain(x);
    expect(b).toEqual(expect.arrayContaining(['open', 'openNewTab', 'favorite', 'copyLink']));
  });

  it('mit Unterseiten zwei Wege in den Papierkorb, Klappen nur, wo es etwas zu klappen gibt', () => {
    const b = seitenBefehle({ ...lage, unterseiten: 2 }, { auf: true, zu: false });
    expect(b).toEqual(expect.arrayContaining(['trashBlock', 'trash', 'expandAll']));
    expect(b).not.toContain('collapseAll');
  });

  it('die oberste Ebene kennt nur Anlegen und Klappen; Entfernen nur leer', () => {
    const l = {
      schreiben: true,
      ordnen: true,
      mails: false,
      hoch: false,
      runter: true,
      leer: false,
    };
    expect(abschnittBefehle(l, { auf: false, zu: true }, true)).toEqual([
      'newPage',
      '|',
      'collapseAll',
    ]);
    const b = abschnittBefehle(l, zu);
    expect(b).toEqual(expect.arrayContaining(['rename', 'down', 'color', 'icon']));
    expect(b).not.toContain('remove');
    expect(abschnittBefehle({ ...l, leer: true }, zu)).toContain('remove');
    // At the place of work (ordering off): no colors, no renaming.
    expect(abschnittBefehle({ ...l, ordnen: false }, zu)).toEqual(['newPage']);
  });
});

describe('das Kontextmenü', () => {
  it('führt aus und schließt; Escape schließt; der Fokus geht auf den ersten Eintrag', async () => {
    const onClose = vi.fn();
    const eins = vi.fn();
    await zeige(
      createElement(NotebookContextMenu, {
        at: { x: 10, y: 10 },
        title: 'Seite A',
        items: [
          { key: 'eins', label: 'Eins', onSelect: eins },
          { key: 'zwei', label: 'Zwei', onSelect: vi.fn(), separator: true },
        ],
        onClose,
      })
    );
    const menue = document.querySelector<HTMLElement>('[data-testid="notebook-context-menu"]')!;
    expect(menue.getAttribute('aria-label')).toBe('Seite A');
    expect(document.activeElement?.getAttribute('data-menu')).toBe('eins');
    act(() => {
      menue.dispatchEvent(new KeyboardEvent('keydown', { key: 'ArrowDown', bubbles: true }));
    });
    expect(document.activeElement?.getAttribute('data-menu')).toBe('zwei');
    act(() => menue.querySelector<HTMLButtonElement>('[data-menu="eins"]')!.click());
    expect(eins).toHaveBeenCalledOnce();
    expect(onClose).toHaveBeenCalledOnce();
    act(() => {
      menue.dispatchEvent(new KeyboardEvent('keydown', { key: 'Escape', bubbles: true }));
    });
    expect(onClose).toHaveBeenCalledTimes(2);
  });

  it('ein Untermenü ersetzt den Inhalt, „Zurück“ und Escape führen zurück, nicht hinaus', async () => {
    const onClose = vi.fn();
    const ziel = vi.fn();
    await zeige(
      createElement(NotebookContextMenu, {
        at: { x: 10, y: 10 },
        title: 'Seite A',
        items: [
          {
            key: 'moveTo',
            label: 'Verschieben nach',
            children: [{ key: 'ziel:K', label: 'Kunden', onSelect: ziel }],
          },
        ],
        onClose,
      })
    );
    const menue = document.querySelector<HTMLElement>('[data-testid="notebook-context-menu"]')!;
    act(() => menue.querySelector<HTMLButtonElement>('[data-menu="moveTo"]')!.click());
    expect(menue.querySelector('[data-menu="ziel:K"]')).not.toBeNull();
    act(() => {
      menue.dispatchEvent(new KeyboardEvent('keydown', { key: 'Escape', bubbles: true }));
    });
    expect(onClose).not.toHaveBeenCalled();
    expect(menue.querySelector('[data-menu="moveTo"]')).not.toBeNull();
    act(() => menue.querySelector<HTMLButtonElement>('[data-menu="moveTo"]')!.click());
    act(() => menue.querySelector<HTMLButtonElement>('[data-menu="ziel:K"]')!.click());
    expect(ziel).toHaveBeenCalledOnce();
  });

  it('ein Klick daneben schließt', async () => {
    const onClose = vi.fn();
    await zeige(
      createElement(NotebookContextMenu, {
        at: { x: 10, y: 10 },
        title: 'X',
        items: [{ key: 'a', label: 'A', onSelect: vi.fn() }],
        onClose,
      })
    );
    act(() => {
      document.body.dispatchEvent(new MouseEvent('mousedown', { bubbles: true }));
    });
    expect(onClose).toHaveBeenCalled();
  });
});

const s = (id: string, extra: Partial<NotebookEntry> = {}): NotebookEntry => ({
  id,
  title: id,
  folder: 'P',
  visibility: 'shared',
  owner: null,
  updatedAt: null,
  ...extra,
});

async function liste(props: Record<string, unknown> = {}) {
  const onOpen = vi.fn();
  const onMenu = vi.fn();
  await zeige(
    createElement(NotebookPageList, {
      pages: [s('A', { icon: '🏠' }), s('B')],
      openId: null,
      loading: false,
      selection: null,
      onToggleSelect: vi.fn(),
      onOpen,
      canOrder: true,
      collapsed: new Set<string>(),
      onCollapse: vi.fn(),
      gezogen: null,
      ziel: null,
      onZiel: vi.fn(),
      onDragStart: () => vi.fn(),
      onDragEnd: vi.fn(),
      onOrder: vi.fn(),
      onMenu,
      hrefOf: (id: string) => `https://x/notizen?note=${id}`,
      ...props,
    })
  );
  return {
    onOpen,
    onMenu,
    zeile: (id: string) => container.querySelector<HTMLButtonElement>(`[data-page="${id}"]`)!,
  };
}

describe('die Seitenliste', () => {
  it('Rechtsklick öffnet das Menü an der Maus, nicht die Seite', async () => {
    const { onMenu, onOpen, zeile } = await liste();
    const ev = new MouseEvent('contextmenu', {
      bubbles: true,
      cancelable: true,
      clientX: 40,
      clientY: 50,
    });
    act(() => {
      zeile('A').dispatchEvent(ev);
    });
    expect(ev.defaultPrevented).toBe(true);
    expect(onMenu).toHaveBeenCalledWith('A', { x: 40, y: 50 });
    expect(onOpen).not.toHaveBeenCalled();
  });

  it('die Menütaste öffnet es an der Zeile', async () => {
    const { onMenu, zeile } = await liste();
    act(() => {
      zeile('B').dispatchEvent(
        new KeyboardEvent('keydown', { key: 'ContextMenu', bubbles: true, cancelable: true })
      );
    });
    expect(onMenu).toHaveBeenCalledWith('B', expect.objectContaining({ x: expect.any(Number) }));
  });

  it('Mittelklick und Strg+Klick öffnen in neuem Tab (E4), ein Klick öffnet hier', async () => {
    const offen = vi.spyOn(window, 'open').mockReturnValue(null);
    const { onOpen, zeile } = await liste();
    act(() => {
      zeile('A').dispatchEvent(
        new MouseEvent('auxclick', { bubbles: true, cancelable: true, button: 1 })
      );
    });
    act(() => {
      zeile('A').dispatchEvent(
        new MouseEvent('click', { bubbles: true, cancelable: true, ctrlKey: true })
      );
    });
    expect(offen).toHaveBeenCalledTimes(2);
    expect(offen).toHaveBeenCalledWith('https://x/notizen?note=A', '_blank', 'noopener');
    expect(onOpen).not.toHaveBeenCalled();
    act(() => zeile('B').click());
    expect(onOpen).toHaveBeenCalledWith('B');
  });

  it('zeigt das Icon der Seite (E2)', async () => {
    const { zeile } = await liste();
    expect(zeile('A').querySelector('[data-testid="notebook-icon"]')?.textContent).toBe('🏠');
    expect(zeile('B').querySelector('[data-testid="notebook-icon"]')).toBeNull();
  });

  it('beim Ziehen: Einfügelinie und Schild mit dem Ziel (E5)', async () => {
    await liste({ ziel: { art: 'page', id: 'B', wo: 'before' } });
    const b = container.querySelector('[data-page="B"]')!.parentElement!;
    expect(b.querySelector('[data-testid="notebook-drop-line"]')).not.toBeNull();
    expect(b.querySelector('[data-testid="notebook-drop-hint"]')?.textContent).toBe(
      'notebook.dropBefore:B'
    );
    const a = container.querySelector('[data-page="A"]')!.parentElement!;
    expect(a.querySelector('[data-testid="notebook-drop-hint"]')).toBeNull();
  });
});

describe('Rückgängig (E1)', () => {
  it('nimmt den Schritt zurück und geht', async () => {
    const undo = vi.fn().mockResolvedValue(undefined);
    const onClose = vi.fn();
    await zeige(
      createElement(NotebookUndo, {
        schritt: { text: '„A“ verschoben', undo, key: 1 },
        onClose,
        onError: vi.fn(),
      })
    );
    await act(async () => {
      container.querySelector<HTMLButtonElement>('[data-testid="notebook-undo-button"]')!.click();
    });
    expect(undo).toHaveBeenCalledOnce();
    expect(onClose).toHaveBeenCalled();
  });

  it('geht nach der Frist von selbst; ein reiner Hinweis hat keinen Knopf', async () => {
    vi.useFakeTimers();
    const onClose = vi.fn();
    await zeige(
      createElement(NotebookUndo, {
        schritt: { text: 'kopiert', key: 2 },
        onClose,
        onError: vi.fn(),
      })
    );
    expect(container.querySelector('[data-testid="notebook-undo-button"]')).toBeNull();
    act(() => {
      vi.advanceTimersByTime(RUECKWEG_MS);
    });
    expect(onClose).toHaveBeenCalledOnce();
  });

  it('ein gescheiterter Rückweg meldet sich', async () => {
    const onError = vi.fn();
    await zeige(
      createElement(NotebookUndo, {
        schritt: { text: 'x', undo: () => Promise.reject(new Error('403')), key: 3 },
        onClose: vi.fn(),
        onError,
      })
    );
    await act(async () => {
      container.querySelector<HTMLButtonElement>('[data-testid="notebook-undo-button"]')!.click();
    });
    expect(onError).toHaveBeenCalledWith(expect.stringContaining('403'));
  });
});

describe('Zeichen und Hinweis', () => {
  it('Emoji als Text, ohne Icon mit Farbe ein Punkt, ohne beides nichts', async () => {
    await zeige(
      createElement('div', null, [
        createElement(NotizZeichen, { key: 1, icon: '📁', color: 'blau' }),
        createElement(NotizZeichen, { key: 2, color: 'rot' }),
        createElement(NotizZeichen, { key: 3 }),
      ])
    );
    const icon = container.querySelector('[data-testid="notebook-icon"]')!;
    expect(icon.textContent).toBe('📁');
    expect(icon.className).toContain('text-sky-600');
    expect(container.querySelectorAll('[data-testid="notebook-color-dot"]')).toHaveLength(1);
  });

  it('der Aktualisierungs-Hinweis belegt keinen Platz (ADR 0528)', async () => {
    await zeige(createElement(RefreshHint));
    const huelle = container.querySelector<HTMLElement>('[data-testid="page-refresh"]')!;
    // Height 0, no gap, strip absolute — the heading below it stays put.
    expect(huelle.className).toContain('h-0');
    expect(huelle.className).not.toMatch(/\bm[tby]?-\d/);
    const streifen = huelle.firstElementChild as HTMLElement;
    expect(streifen.className).toContain('absolute');
    expect(streifen.className).toContain('animate-skeleton-appear');
    expect(streifen.className).not.toContain('bg-blue-500');
  });
});
