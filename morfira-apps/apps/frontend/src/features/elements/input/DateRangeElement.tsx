import { useState, useEffect } from 'react';
import { usePageContext } from '../../page-context/use-page-context.js';
import { useReloadContext } from '../../page-viewer/reload-context.js';
import { resolveDefaultValue } from './default-value.js';
import { useOptionalFormContext } from '../form/form-context.js';
import type { ElementProps } from '../registry.js';
import { FELD_EINZEILIG } from './feld-stil.js';

interface DateRangeConfig {
  label?: string;
  helpText?: string;
  defaultFrom?: string;
  defaultTo?: string;
  required?: boolean;
  autoApply?: boolean;
}

/**
 * From/to date filter. Registers `{ from, to }` under the element ref so SQL data
 * sources can reference `${page.elements.<ref>.from}` / `.to`. Mirrors the
 * DatePicker registration contract (reload on change unless inside a form).
 */
export default function DateRangeElement({ element }: ElementProps) {
  const config = element.config as unknown as DateRangeConfig;
  const ctx = usePageContext();
  const { triggerReload } = useReloadContext();
  const inForm = useOptionalFormContext() !== null;
  const refName = element.ref_name;

  const [from, setFrom] = useState(resolveDefaultValue(ctx, config.defaultFrom));
  const [to, setTo] = useState(resolveDefaultValue(ctx, config.defaultTo));

  useEffect(() => {
    if (!refName) return;
    ctx.register(refName, { value: { from, to }, from, to, _type: 'date-range' });
    return () => {
      ctx.unregister(refName);
    };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  const apply = (nextFrom: string, nextTo: string) => {
    if (!refName) return;
    ctx.register(refName, {
      value: { from: nextFrom, to: nextTo },
      from: nextFrom,
      to: nextTo,
      _type: 'date-range',
    });
    if (config.autoApply !== false && !inForm) {
      triggerReload(refName, ctx.getTree().page.elements);
    }
  };

  return (
    <div className="flex flex-col gap-1">
      {config.label && (
        <label className="text-sm font-medium text-gray-700 dark:text-gray-200">
          {config.label}
        </label>
      )}
      <div className="flex items-center gap-2">
        <input
          type="date"
          value={from}
          required={config.required}
          onChange={(e) => {
            setFrom(e.target.value);
            apply(e.target.value, to);
          }}
          className={FELD_EINZEILIG}
        />
        <span className="text-gray-400 dark:text-gray-500 text-sm">–</span>
        <input
          type="date"
          value={to}
          required={config.required}
          onChange={(e) => {
            setTo(e.target.value);
            apply(from, e.target.value);
          }}
          className={FELD_EINZEILIG}
        />
      </div>
      {config.helpText && (
        <p className="text-xs text-gray-400 dark:text-gray-500">{config.helpText}</p>
      )}
    </div>
  );
}
