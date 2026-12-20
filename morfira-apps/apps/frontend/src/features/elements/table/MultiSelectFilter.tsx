import { useEffect, useMemo, useState } from 'react';
import { createPortal } from 'react-dom';
import { useTranslation } from 'react-i18next';
import { useFloatingPanel } from '../../shared/use-floating-panel.js';
import { filterOptions, type SelectOption } from './table-edit.js';

/** From this many values on the list gets a search field — below that you can survey it anyway. */
const SEARCH_FROM = 9;

/**
 * Multi-select as a drop-down with check marks (ADR 0260) — the header filter `multiselect`.
 *
 * Closed it looks like the other choice filters: a row with “Alle” (all), the chosen value or
 * “3 ausgewählt” (3 selected). Open, a list with a check mark per value appears; it stays
 * open when checking, so that several values are chosen in one go.
 *
 * The list hangs on the document via a portal and stands `fixed` under the button: the table header sits
 * in a scroll container that cuts off everything protruding beyond it — with a table
 * of two rows the list would hardly be visible otherwise. On scrolling and on size changes
 * it moves along and stays in view — far down it opens upward (`useFloatingPanel`, ADR 0266).
 */
export default function MultiSelectFilter({
  options,
  value,
  onChange,
  className,
}: {
  options: SelectOption[];
  value: string[];
  onChange: (next: string[]) => void;
  className?: string;
}) {
  const { t } = useTranslation();
  const [open, setOpen] = useState(false);
  const [query, setQuery] = useState('');
  const {
    anchorRef: buttonRef,
    panelRef,
    style,
  } = useFloatingPanel<HTMLButtonElement, HTMLDivElement>(open, {
    matchAnchorWidth: true,
    minWidth: 160,
    maxHeight: 256,
  });

  const chosen = useMemo(() => new Set(value), [value]);
  const shown = useMemo(() => filterOptions(options, query), [options, query]);

  const summary =
    value.length === 0
      ? t('table.filterAll')
      : value.length === 1
        ? (options.find((o) => o.value === value[0])?.label ?? value[0])
        : t('table.filterSelected', { count: value.length });

  const toggle = (v: string) =>
    onChange(chosen.has(v) ? value.filter((x) => x !== v) : [...value, v]);

  // Close on click outside and with Escape.
  useEffect(() => {
    if (!open) return;
    const onDown = (e: PointerEvent) => {
      const target = e.target as Node;
      if (panelRef.current?.contains(target) || buttonRef.current?.contains(target)) return;
      setOpen(false);
    };
    const onKey = (e: KeyboardEvent) => {
      if (e.key !== 'Escape') return;
      setOpen(false);
      buttonRef.current?.focus();
    };
    document.addEventListener('pointerdown', onDown);
    document.addEventListener('keydown', onKey);
    return () => {
      document.removeEventListener('pointerdown', onDown);
      document.removeEventListener('keydown', onKey);
    };
  }, [open, buttonRef, panelRef]);

  useEffect(() => {
    if (!open) setQuery('');
  }, [open]);

  return (
    <>
      <button
        ref={buttonRef}
        type="button"
        aria-haspopup="listbox"
        aria-expanded={open}
        title={value.length > 1 ? value.join(', ') : undefined}
        onClick={() => setOpen((o) => !o)}
        className={`${className ?? ''} flex items-center justify-between gap-1 text-left`}
      >
        <span className="truncate">{summary}</span>
        <span aria-hidden="true" className="shrink-0 text-content-faint">
          ▾
        </span>
      </button>
      {open &&
        createPortal(
          <div
            ref={panelRef}
            style={style}
            data-multiselect-panel=""
            className="fixed z-[130] flex flex-col overflow-hidden rounded border border-edge bg-surface text-xs text-content shadow-lg"
          >
            {options.length >= SEARCH_FROM && (
              <input
                type="text"
                value={query}
                autoFocus
                onChange={(e) => setQuery(e.target.value)}
                placeholder={t('table.searchPlaceholder')}
                className="m-1 rounded border border-edge bg-surface px-2 py-0.5 focus:outline-none focus:ring-1 focus:ring-blue-400"
              />
            )}
            <div role="listbox" aria-multiselectable="true" className="overflow-auto py-0.5">
              {shown.length === 0 && (
                <div className="px-2 py-1 text-content-faint">{t('table.filterNoValues')}</div>
              )}
              {shown.map((o) => (
                <label
                  key={o.value}
                  role="option"
                  aria-selected={chosen.has(o.value)}
                  className="flex cursor-pointer items-center gap-2 whitespace-nowrap px-2 py-1 hover:bg-surface-muted"
                >
                  <input
                    type="checkbox"
                    checked={chosen.has(o.value)}
                    onChange={() => toggle(o.value)}
                    className="h-3.5 w-3.5 accent-blue-600"
                  />
                  {o.label}
                </label>
              ))}
            </div>
            {value.length > 0 && (
              <button
                type="button"
                onClick={() => onChange([])}
                className="border-t border-edge px-2 py-1 text-left text-content-muted hover:bg-surface-muted"
              >
                {t('table.filterClear')}
              </button>
            )}
          </div>,
          document.body
        )}
    </>
  );
}
