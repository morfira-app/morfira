import { useEffect, useMemo, useState } from 'react';
import { createPortal } from 'react-dom';
import { useTranslation } from 'react-i18next';
import { X } from 'lucide-react';
import { useFloatingPanel } from '../shared/use-floating-panel.js';
import { listIconSets, renderIcon } from './registry.js';
import { parseIconValue, toIconValue } from './types.js';

interface Props {
  /** Current stored icon value `"<setId>:<name>"` (or empty). */
  value: string;
  onChange: (value: string) => void;
}

// Cap the rendered grid so a 1600-icon set stays responsive; users narrow via search.
const MAX_RESULTS = 240;

/**
 * Generic, set-agnostic icon picker. Lists every registered `IconSet` as a tab
 * and renders a searchable grid. The selected value is fully qualified
 * (`<setId>:<name>`), so the same control works for any added library.
 *
 * The list hangs on the document via a portal and is kept in view (`useFloatingPanel`, ADR 0266):
 * it used to stand `absolute` below the button and stuck out of the window on the right in the properties panel.
 */
export default function IconPicker({ value, onChange }: Props) {
  const { t } = useTranslation();
  const sets = listIconSets();
  const parsed = parseIconValue(value);

  const [open, setOpen] = useState(false);
  const [activeSetId, setActiveSetId] = useState(parsed?.setId ?? sets[0]?.id ?? '');
  const [search, setSearch] = useState('');
  const { anchorRef, panelRef, style } = useFloatingPanel<HTMLButtonElement, HTMLDivElement>(open);

  // Close on a click outside the button and list, and with Escape. The list sits in the portal —
  // "outside the button" alone would mean every click in the list closes it.
  useEffect(() => {
    if (!open) return;
    const onPointerDown = (e: MouseEvent) => {
      const target = e.target as Node;
      if (anchorRef.current?.contains(target) || panelRef.current?.contains(target)) return;
      setOpen(false);
    };
    const onKey = (e: KeyboardEvent) => {
      if (e.key !== 'Escape') return;
      setOpen(false);
      anchorRef.current?.focus();
    };
    document.addEventListener('mousedown', onPointerDown);
    document.addEventListener('keydown', onKey);
    return () => {
      document.removeEventListener('mousedown', onPointerDown);
      document.removeEventListener('keydown', onKey);
    };
  }, [open, anchorRef, panelRef]);

  const activeSet = sets.find((s) => s.id === activeSetId) ?? sets[0];

  const results = useMemo(() => {
    if (!activeSet) return [];
    const q = search.trim().toLowerCase();
    const names = q ? activeSet.names.filter((n) => n.toLowerCase().includes(q)) : activeSet.names;
    return names.slice(0, MAX_RESULTS);
  }, [activeSet, search]);

  const total = useMemo(() => {
    if (!activeSet) return 0;
    const q = search.trim().toLowerCase();
    return q
      ? activeSet.names.filter((n) => n.toLowerCase().includes(q)).length
      : activeSet.names.length;
  }, [activeSet, search]);

  const select = (name: string) => {
    if (activeSet) onChange(toIconValue(activeSet.id, name));
    setOpen(false);
  };

  return (
    <div>
      <button
        ref={anchorRef}
        type="button"
        aria-haspopup="dialog"
        aria-expanded={open}
        onClick={() => setOpen((o) => !o)}
        className="h-9 w-full flex items-center gap-2 px-3 border border-gray-300 dark:border-gray-600 rounded-lg text-sm text-gray-700 dark:text-gray-200 hover:bg-gray-50 dark:hover:bg-gray-700 focus:outline-none focus:ring-2 focus:ring-blue-500"
      >
        {parsed ? (
          <>
            <span className="text-lg leading-none text-gray-700 dark:text-gray-200">
              {renderIcon(value)}
            </span>
            <span className="truncate font-mono text-xs text-gray-500 dark:text-gray-400">
              {parsed.name}
            </span>
          </>
        ) : (
          <span className="text-gray-400 dark:text-gray-500">{t('iconPicker.placeholder')}</span>
        )}
        {value && (
          <X
            className="ml-auto w-4 h-4 text-gray-400 dark:text-gray-500 hover:text-gray-700 dark:hover:text-gray-200 shrink-0"
            onClick={(e) => {
              e.stopPropagation();
              onChange('');
            }}
          />
        )}
      </button>

      {open &&
        createPortal(
          <div
            ref={panelRef}
            style={style}
            data-icon-picker-panel=""
            className="fixed z-[130] w-72 overflow-y-auto bg-white dark:bg-gray-800 border border-gray-200 dark:border-gray-700 rounded-lg shadow-xl p-2"
          >
            {sets.length > 1 && (
              <div className="flex gap-1 mb-2">
                {sets.map((s) => (
                  <button
                    key={s.id}
                    type="button"
                    onClick={() => setActiveSetId(s.id)}
                    className={[
                      'px-2 py-1 text-xs rounded-md',
                      s.id === activeSet?.id
                        ? 'bg-blue-100 dark:bg-blue-900/40 text-blue-700 dark:text-blue-300'
                        : 'text-gray-500 dark:text-gray-400 hover:bg-gray-100 dark:hover:bg-gray-700',
                    ].join(' ')}
                  >
                    {s.label}
                  </button>
                ))}
              </div>
            )}

            <input
              type="text"
              value={search}
              onChange={(e) => setSearch(e.target.value)}
              placeholder={t('iconPicker.search')}
              autoFocus
              className="w-full px-2 py-1.5 mb-2 border border-gray-300 dark:border-gray-600 rounded-md text-sm focus:outline-none focus:ring-2 focus:ring-blue-500"
            />

            {results.length === 0 ? (
              <p className="py-6 text-center text-xs text-gray-400 dark:text-gray-500">
                {t('iconPicker.noResults')}
              </p>
            ) : (
              <div className="grid grid-cols-7 gap-1 max-h-56 overflow-y-auto">
                {results.map((name) => {
                  const isSelected = parsed?.setId === activeSet?.id && parsed?.name === name;
                  return (
                    <button
                      key={name}
                      type="button"
                      title={name}
                      onClick={() => select(name)}
                      className={[
                        'aspect-square flex items-center justify-center text-xl rounded-md',
                        isSelected
                          ? 'bg-blue-100 dark:bg-blue-900/40 text-blue-700 dark:text-blue-300'
                          : 'text-gray-700 dark:text-gray-200 hover:bg-gray-100 dark:hover:bg-gray-700',
                      ].join(' ')}
                    >
                      {activeSet?.render(name)}
                    </button>
                  );
                })}
              </div>
            )}

            {total > results.length && (
              <p className="mt-1 text-center text-[11px] text-gray-400 dark:text-gray-500">
                {t('iconPicker.more', { count: total - results.length })}
              </p>
            )}
          </div>,
          document.body
        )}
    </div>
  );
}
