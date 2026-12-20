import { useMemo, useRef, useState, type KeyboardEvent } from 'react';
import { useTranslation } from 'react-i18next';
import { filterOptions, type SelectOption } from './table-edit.js';

/**
 * Type-to-filter combobox (T6) shared by the table's inline-edit select and the select header
 * filter — the lightweight take on Tabulator's "list" editor for columns with many options.
 * Tailwind-only, keyboard-navigable (↑/↓/Enter/Escape), no third-party dependency. Picking an
 * option calls `onChange(value)`; `allowEmpty` adds a clear entry (used by the header filter).
 */
export default function SearchableSelect({
  options,
  value,
  onChange,
  placeholder,
  className,
  disabled,
  autoFocus,
  onCancel,
  allowEmpty,
  emptyLabel = '—',
}: {
  options: SelectOption[];
  value: string;
  onChange: (value: string) => void;
  placeholder?: string;
  className?: string;
  disabled?: boolean;
  autoFocus?: boolean;
  /** Called on Escape. */
  onCancel?: () => void;
  /** Offer a leading entry that clears the value (header filter "all"). */
  allowEmpty?: boolean;
  emptyLabel?: string;
}) {
  const { t } = useTranslation();
  const [query, setQuery] = useState('');
  const [open, setOpen] = useState(false);
  const [highlight, setHighlight] = useState(0);
  const blurTimer = useRef<ReturnType<typeof setTimeout> | null>(null);

  const selectedLabel = options.find((o) => o.value === value)?.label ?? '';

  const filtered = useMemo(() => {
    const list = filterOptions(options, query);
    return allowEmpty ? [{ value: '', label: emptyLabel }, ...list] : list;
  }, [options, query, allowEmpty, emptyLabel]);

  const pick = (v: string) => {
    onChange(v);
    setOpen(false);
    setQuery('');
  };

  const onKeyDown = (e: KeyboardEvent<HTMLInputElement>) => {
    if (e.key === 'Escape') {
      if (open) setOpen(false);
      else onCancel?.();
      return;
    }
    if (e.key === 'ArrowDown') {
      e.preventDefault();
      setOpen(true);
      setHighlight((h) => Math.min(h + 1, filtered.length - 1));
    } else if (e.key === 'ArrowUp') {
      e.preventDefault();
      setHighlight((h) => Math.max(h - 1, 0));
    } else if (e.key === 'Enter') {
      e.preventDefault();
      const opt = filtered[highlight];
      if (opt) pick(opt.value);
    }
  };

  return (
    <span className="relative block">
      <input
        type="text"
        value={open ? query : selectedLabel}
        placeholder={placeholder ?? t('table.searchPlaceholder')}
        className={className}
        disabled={disabled}
        autoFocus={autoFocus}
        onChange={(e) => {
          setQuery(e.target.value);
          setOpen(true);
          setHighlight(0);
        }}
        onFocus={() => {
          setOpen(true);
          setQuery('');
        }}
        onBlur={() => {
          blurTimer.current = setTimeout(() => setOpen(false), 120);
        }}
        onClick={(e) => e.stopPropagation()}
        onKeyDown={onKeyDown}
      />
      {open && filtered.length > 0 && (
        <span className="absolute left-0 top-full z-50 mt-0.5 block max-h-48 w-full overflow-auto rounded border border-gray-200 dark:border-gray-700 bg-white dark:bg-gray-800 shadow-lg">
          {filtered.map((o, i) => (
            <button
              key={o.value || '__empty'}
              type="button"
              // mouseDown (not click) so it fires before the input blur closes the list
              onMouseDown={(e) => {
                e.preventDefault();
                if (blurTimer.current) clearTimeout(blurTimer.current);
                pick(o.value);
              }}
              className={`block w-full px-2 py-1 text-left text-xs ${
                i === highlight
                  ? 'bg-blue-50 dark:bg-blue-950/40 text-blue-700 dark:text-blue-300'
                  : 'text-gray-700 dark:text-gray-200 hover:bg-gray-50 dark:hover:bg-gray-700'
              }`}
            >
              {o.label}
            </button>
          ))}
        </span>
      )}
    </span>
  );
}
