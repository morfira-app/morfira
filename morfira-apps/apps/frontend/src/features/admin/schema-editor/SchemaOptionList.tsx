import { useState } from 'react';
import { useTranslation } from 'react-i18next';
import { ChevronDown, ChevronUp, Plus, X } from 'lucide-react';

import { cleanList } from './schema-draft.js';

const inputCls =
  'w-full min-w-0 rounded border border-edge bg-surface px-2 py-1 text-sm text-content placeholder:text-content-subtle focus:border-edge-strong focus:outline-none';
const iconBtn = 'shrink-0 rounded p-0.5 text-content-subtle hover:text-content disabled:opacity-30';

/**
 * The allowed values of a choice field as a **list** (ADR 0264): one row per value that can be
 * changed, moved and removed, below it a field for new values.
 *
 * The dialog's field table holds the values in a comma field. With 14 values like
 * “Drucker / Scanner” or “Solar / Strom” you only see the beginning of the first there — and a comma
 * in the value could not be expressed at all. Several values at once still work: pasted text with
 * line breaks becomes one value per line.
 */
export default function SchemaOptionList({
  options,
  onChange,
}: {
  options: string[];
  onChange: (next: string[]) => void;
}) {
  const { t } = useTranslation();
  const [neu, setNeu] = useState('');

  const add = () => {
    const values = neu.split(/\r?\n/);
    const next = cleanList([...options, ...values]);
    if (next.length !== options.length) onChange(next);
    setNeu('');
  };
  const set = (index: number, value: string) =>
    onChange(options.map((o, i) => (i === index ? value : o)));
  const move = (index: number, delta: -1 | 1) => {
    const target = index + delta;
    if (target < 0 || target >= options.length) return;
    const next = [...options];
    const [moved] = next.splice(index, 1);
    next.splice(target, 0, moved!);
    onChange(next);
  };

  return (
    <div data-testid="schema-option-list" className="space-y-2">
      {options.length === 0 ? (
        <p className="text-xs text-content-subtle">{t('database.structure.optionsEmpty')}</p>
      ) : (
        <ol className="grid gap-1 sm:grid-cols-2">
          {options.map((option, index) => (
            <li key={index} className="flex items-center gap-1">
              <span className="flex flex-col">
                <button
                  type="button"
                  aria-label={t('schemaEditor.moveUp')}
                  disabled={index === 0}
                  onClick={() => move(index, -1)}
                  className={iconBtn}
                >
                  <ChevronUp className="h-3 w-3" />
                </button>
                <button
                  type="button"
                  aria-label={t('schemaEditor.moveDown')}
                  disabled={index === options.length - 1}
                  onClick={() => move(index, 1)}
                  className={iconBtn}
                >
                  <ChevronDown className="h-3 w-3" />
                </button>
              </span>
              <input
                className={inputCls}
                value={option}
                aria-label={t('database.structure.optionValue', { index: index + 1 })}
                onChange={(e) => set(index, e.target.value)}
                // Values emptied and duplicates are only cleaned up on leaving — while typing
                // a trailing space could otherwise never be entered.
                onBlur={() => {
                  const clean = cleanList(options);
                  if (clean.length !== options.length || clean.some((o, i) => o !== options[i])) {
                    onChange(clean);
                  }
                }}
              />
              <button
                type="button"
                aria-label={t('database.structure.optionRemove', { value: option })}
                title={t('database.structure.optionRemove', { value: option })}
                onClick={() => onChange(options.filter((_, i) => i !== index))}
                className="shrink-0 rounded p-1 text-content-subtle hover:text-red-500"
              >
                <X className="h-4 w-4" />
              </button>
            </li>
          ))}
        </ol>
      )}
      <div className="flex items-start gap-2">
        <textarea
          rows={1}
          value={neu}
          placeholder={t('database.structure.optionsAddPlaceholder')}
          aria-label={t('database.structure.optionsAdd')}
          onChange={(e) => setNeu(e.target.value)}
          onKeyDown={(e) => {
            if (e.key === 'Enter' && !e.shiftKey) {
              e.preventDefault();
              add();
            }
          }}
          className={`${inputCls} resize-y`}
        />
        <button
          type="button"
          onClick={add}
          disabled={neu.trim() === ''}
          className="flex shrink-0 items-center gap-1 rounded border border-edge px-2 py-1 text-sm text-content hover:bg-surface-muted disabled:opacity-50"
        >
          <Plus className="h-4 w-4" />
          {t('database.structure.optionsAdd')}
        </button>
      </div>
    </div>
  );
}
