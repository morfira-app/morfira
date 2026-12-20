import { useEffect, useLayoutEffect, useRef, useState, type ReactNode } from 'react';
import { createPortal } from 'react-dom';
import { useTranslation } from 'react-i18next';

/** An entry in the context menu (ADR 0529). */
export interface MenuePunkt {
  key: string;
  label: string;
  /** Execute and close. */
  onSelect?: () => void;
  /** A submenu: further entries … */
  children?: MenuePunkt[];
  /** … or a surface of its own (colors, icons). `close` closes the whole menu. */
  panel?: (close: () => void) => ReactNode;
  danger?: boolean;
  /** Shortcut as a hint on the right (e.g. “Tab”). */
  hint?: string;
  /** A separator line before this entry. */
  separator?: boolean;
}

interface Props {
  /** Where the menu opens — pointer, when called by keyboard the row. */
  at: { x: number; y: number };
  /** What it applies to — stands as a header above the entries. */
  title: string;
  items: MenuePunkt[];
  onClose: () => void;
}

const RAND = 8;

/**
 * The notebook's context menu (ADR 0529): right-click, long press and the menu key open
 * the same menu over the same list of commands. Submenus replace the content (“‹ Zurück” (back)),
 * instead of unfolding sideways — so it also fits on a phone.
 *
 * It hangs on the document via a portal (like the table's selection lists), is pushed to the
 * screen edge, and Escape, a click beside it, scrolling or a window change close it. Focus
 * then returns to where it was before.
 */
export default function NotebookContextMenu({ at, title, items, onClose }: Props) {
  const { t } = useTranslation();
  const ref = useRef<HTMLDivElement | null>(null);
  const [stapel, setStapel] = useState<MenuePunkt[]>([]);
  const [pos, setPos] = useState(at);
  const vorher = useRef<Element | null>(null);

  const ebene = stapel.at(-1);
  const eintraege = ebene ? (ebene.children ?? []) : items;

  // Remember focus and give it back on closing.
  useEffect(() => {
    vorher.current = document.activeElement;
    return () => {
      const el = vorher.current;
      if (el instanceof HTMLElement && el.isConnected) el.focus();
    };
  }, []);

  // Push into the visible area — only once the size is known.
  useLayoutEffect(() => {
    const el = ref.current;
    if (!el) return;
    const r = el.getBoundingClientRect();
    setPos({
      x: Math.max(RAND, Math.min(at.x, window.innerWidth - r.width - RAND)),
      y: Math.max(RAND, Math.min(at.y, window.innerHeight - r.height - RAND)),
    });
  }, [at, stapel]);

  // The first entry gets focus — also after switching into a submenu.
  useEffect(() => {
    ref.current?.querySelector<HTMLElement>('[role="menuitem"], input, button')?.focus();
  }, [stapel]);

  useEffect(() => {
    const daneben = (e: MouseEvent) => {
      const ziel = e.target as Element | null;
      if (ref.current?.contains(ziel)) return;
      // The icon picker hangs in a portal of its own; a click there belongs to the menu.
      if (ziel?.closest?.('[data-icon-picker-panel]')) return;
      onClose();
    };
    const gescrollt = (e: Event) => {
      if (ref.current?.contains(e.target as Node)) return;
      if ((e.target as Element | null)?.closest?.('[data-icon-picker-panel]')) return;
      onClose();
    };
    document.addEventListener('mousedown', daneben);
    document.addEventListener('scroll', gescrollt, true);
    window.addEventListener('blur', onClose);
    window.addEventListener('resize', onClose);
    return () => {
      document.removeEventListener('mousedown', daneben);
      document.removeEventListener('scroll', gescrollt, true);
      window.removeEventListener('blur', onClose);
      window.removeEventListener('resize', onClose);
    };
  }, [onClose]);

  const taste = (e: React.KeyboardEvent<HTMLDivElement>) => {
    if (e.key === 'Escape') {
      e.preventDefault();
      e.stopPropagation();
      if (stapel.length > 0) setStapel((s) => s.slice(0, -1));
      else onClose();
      return;
    }
    if (e.key === 'Tab') {
      onClose();
      return;
    }
    if ((e.key === 'ArrowLeft' || e.key === 'Backspace') && stapel.length > 0) {
      if ((e.target as HTMLElement).tagName === 'INPUT') return;
      e.preventDefault();
      setStapel((s) => s.slice(0, -1));
      return;
    }
    if (!['ArrowDown', 'ArrowUp', 'Home', 'End'].includes(e.key)) return;
    const knoepfe = [...(ref.current?.querySelectorAll<HTMLElement>('[role="menuitem"]') ?? [])];
    if (knoepfe.length === 0) return;
    e.preventDefault();
    const i = knoepfe.indexOf(document.activeElement as HTMLElement);
    const n =
      e.key === 'Home'
        ? 0
        : e.key === 'End'
          ? knoepfe.length - 1
          : (i + (e.key === 'ArrowDown' ? 1 : -1) + knoepfe.length) % knoepfe.length;
    knoepfe[n]?.focus();
  };

  const waehle = (p: MenuePunkt) => {
    if (p.children || p.panel) {
      setStapel((s) => [...s, p]);
      return;
    }
    onClose();
    p.onSelect?.();
  };

  return createPortal(
    <div
      ref={ref}
      role="menu"
      aria-label={title}
      data-testid="notebook-context-menu"
      onKeyDown={taste}
      onContextMenu={(e) => e.preventDefault()}
      style={{ left: pos.x, top: pos.y }}
      className="fixed z-[120] max-h-[80vh] w-64 overflow-y-auto rounded border border-edge bg-surface py-1 text-sm text-content shadow-lg"
    >
      <div className="flex items-center gap-1 truncate px-3 pb-1 pt-0.5 text-xs text-content-muted">
        {ebene ? (
          <button
            type="button"
            role="menuitem"
            className="rounded px-1 hover:bg-surface-muted hover:text-content"
            onClick={() => setStapel((s) => s.slice(0, -1))}
          >
            ‹ {t('notebook.menuBack')}
          </button>
        ) : null}
        <span className="truncate">{ebene ? ebene.label : title}</span>
      </div>
      {ebene?.panel ? (
        <div className="px-2 py-1">{ebene.panel(onClose)}</div>
      ) : (
        eintraege.map((p) => (
          <div key={p.key}>
            {p.separator && <div className="my-1 border-t border-edge" />}
            <button
              type="button"
              role="menuitem"
              data-menu={p.key}
              aria-haspopup={p.children || p.panel ? 'menu' : undefined}
              onClick={() => waehle(p)}
              className={`flex w-full items-center gap-2 px-3 py-1.5 text-left hover:bg-surface-muted focus:bg-surface-muted focus:outline-none ${
                p.danger ? 'text-red-600 dark:text-red-400' : ''
              }`}
            >
              <span className="min-w-0 flex-1 truncate">{p.label}</span>
              {p.hint && <span className="shrink-0 text-xs text-content-muted">{p.hint}</span>}
              {(p.children || p.panel) && (
                <span aria-hidden="true" className="shrink-0 text-content-muted">
                  ›
                </span>
              )}
            </button>
          </div>
        ))
      )}
    </div>,
    document.body
  );
}

/** Where a menu opens on a row that was chosen by keyboard. */
const anDerZeile = (el: HTMLElement) => {
  const r = el.getBoundingClientRect();
  return { x: r.left + 16, y: r.bottom };
};

/**
 * Right-click, menu key (Shift+F10) and long press (touch, 500 ms) on a row — all
 * three call `open` with the spot where the menu is to open. One hook per list (the states
 * are shared by all rows, there is only one touch at a time), which supplies the handlers per row.
 * After a long press it swallows the click that releasing triggers — otherwise it would open the page.
 */
export function useKontextAusloeser() {
  const timer = useRef<ReturnType<typeof setTimeout> | null>(null);
  const start = useRef<{ x: number; y: number } | null>(null);
  const lang = useRef(false);
  const abbrechen = () => {
    if (timer.current) clearTimeout(timer.current);
    timer.current = null;
    start.current = null;
  };
  useEffect(() => abbrechen, []);
  return (open: (at: { x: number; y: number }) => void) => ({
    onContextMenu: (e: React.MouseEvent<HTMLElement>) => {
      e.preventDefault();
      abbrechen();
      // The menu key reports (0, 0) — then at the row.
      open(
        e.clientX === 0 && e.clientY === 0
          ? anDerZeile(e.currentTarget)
          : { x: e.clientX, y: e.clientY }
      );
    },
    /** Returns `true` if the key opened the menu. */
    taste: (e: React.KeyboardEvent<HTMLElement>): boolean => {
      if (e.key !== 'ContextMenu' && !(e.key === 'F10' && e.shiftKey)) return false;
      e.preventDefault();
      open(anDerZeile(e.currentTarget));
      return true;
    },
    onTouchStart: (e: React.TouchEvent<HTMLElement>) => {
      const t0 = e.touches[0];
      if (!t0) return;
      lang.current = false;
      const at = { x: t0.clientX, y: t0.clientY };
      start.current = at;
      timer.current = setTimeout(() => {
        timer.current = null;
        lang.current = true;
        open(at);
      }, 500);
    },
    onTouchMove: (e: React.TouchEvent<HTMLElement>) => {
      const t0 = e.touches[0];
      const s = start.current;
      if (s && t0 && Math.hypot(t0.clientX - s.x, t0.clientY - s.y) > 10) abbrechen();
    },
    onTouchEnd: abbrechen,
    onClickCapture: (e: React.MouseEvent<HTMLElement>) => {
      if (!lang.current) return;
      lang.current = false;
      e.preventDefault();
      e.stopPropagation();
    },
  });
}

/**
 * The handlers of a trigger for a row — without `taste` (key), which belongs in the row's `onKeyDown`,
 * which usually does more (arrows, Tab). Without a trigger: nothing.
 */
export function zeilenMenue(m: ReturnType<ReturnType<typeof useKontextAusloeser>> | null) {
  if (!m) return {};
  const { taste, ...rest } = m;
  return { ...rest, onKeyDown: (e: React.KeyboardEvent<HTMLElement>) => void taste(e) };
}
