import { useTranslation } from 'react-i18next';

import type { FormatOption, ParserOption, ParserOptionValue } from './import-options.js';
import { CUSTOM_VALUE, isCustomValue } from './import-options.js';

/**
 * The settings of a file format — **rendered from the parser's declaration**, not coded out
 * per format.
 *
 * The server delivers each format's options (`FileParser.options`, rule 15g): key,
 * input kind, default and allowed values. This component builds fields from them. A new parser with
 * its own switches thus needs **no** line here — only its labels under
 * `importOptions.<format>.<key>` in `de.json`/`en.json` (rule 14). That is exactly the difference
 * from an `if (format === 'csv')` in the dialog, which would be wrong again with the second format.
 */

const inputCls =
  'rounded border border-edge bg-surface px-2 py-1.5 text-sm text-content focus:outline-none focus:ring-1 focus:ring-blue-400';

interface Props {
  format: FormatOption;
  values: Record<string, ParserOptionValue>;
  onChange: (key: string, value: ParserOptionValue) => void;
}

export default function ImportOptionFields({ format, values, onChange }: Props) {
  const { t } = useTranslation();
  if (format.options.length === 0) return null;

  /** Label with a fallback to the technical key — a missing translation must not make
   *  a field unusable (the value stays valid, after all). */
  const label = (option: ParserOption): string => {
    const key = `importOptions.${format.format}.${option.key}.label`;
    const text = t(key);
    return text === key ? option.key : text;
  };
  const choiceLabel = (option: ParserOption, choice: string): string => {
    const key = `importOptions.${format.format}.${option.key}.choice.${choice}`;
    const text = t(key);
    return text === key ? choice : text;
  };
  const hint = (option: ParserOption): string => {
    const key = `importOptions.${format.format}.${option.key}.hint`;
    const text = t(key);
    return text === key ? '' : text;
  };

  return (
    <fieldset className="rounded border border-edge px-3 py-2">
      <legend className="px-1 text-xs text-content-subtle">{t('records.formatOptions')}</legend>
      <div className="flex flex-wrap items-start gap-3">
        {format.options.map((option) => {
          const value = values[option.key] ?? option.default ?? '';
          const optionHint = hint(option);

          if (option.type === 'boolean') {
            return (
              <label key={option.key} className="flex items-center gap-2 py-1.5 text-sm">
                <input
                  type="checkbox"
                  checked={value === true || value === 'true'}
                  onChange={(e) => onChange(option.key, e.target.checked)}
                />
                <span className="text-content" title={optionHint}>
                  {label(option)}
                </span>
              </label>
            );
          }

          if (option.type === 'select') {
            const choices = option.choices ?? [];
            const custom = isCustomValue(String(value), choices);
            return (
              <label key={option.key} className="flex flex-col gap-1">
                <span className="text-xs text-content-subtle" title={optionHint}>
                  {label(option)}
                </span>
                <div className="flex gap-1">
                  <select
                    value={custom ? CUSTOM_VALUE : String(value)}
                    onChange={(e) =>
                      onChange(option.key, e.target.value === CUSTOM_VALUE ? '' : e.target.value)
                    }
                    className={inputCls}
                  >
                    {choices.map((choice) => (
                      <option key={choice} value={choice}>
                        {choiceLabel(option, choice)}
                      </option>
                    ))}
                    {option.allowCustom && (
                      <option value={CUSTOM_VALUE}>{t('records.optionCustom')}</option>
                    )}
                  </select>
                  {custom && (
                    <input
                      type="text"
                      autoFocus
                      value={String(value)}
                      maxLength={4}
                      aria-label={t('records.optionCustom')}
                      onChange={(e) => onChange(option.key, e.target.value)}
                      className={`${inputCls} w-16 font-mono`}
                    />
                  )}
                </div>
              </label>
            );
          }

          return (
            <label key={option.key} className="flex flex-col gap-1">
              <span className="text-xs text-content-subtle" title={optionHint}>
                {label(option)}
              </span>
              <input
                type={option.type === 'number' ? 'number' : 'text'}
                value={String(value)}
                min={option.type === 'number' ? 1 : undefined}
                placeholder={optionHint}
                onChange={(e) =>
                  onChange(
                    option.key,
                    option.type === 'number' ? Number(e.target.value) : e.target.value
                  )
                }
                className={`${inputCls} ${option.type === 'number' ? 'w-24' : 'w-40'}`}
              />
            </label>
          );
        })}
      </div>
    </fieldset>
  );
}
