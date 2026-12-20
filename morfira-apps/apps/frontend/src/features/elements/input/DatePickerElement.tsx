import { useState, useEffect, useId } from 'react';
import { dateElementValue } from '@morfira/builder-shared';
import { usePageContext } from '../../page-context/use-page-context.js';
import { useReloadContext } from '../../page-viewer/reload-context.js';
import { resolveDefaultValue, useFollowActionValues, useFollowParams } from './default-value.js';
import { useOptionalFormContext } from '../form/form-context.js';
import type { ElementProps } from '../registry.js';
import { FELD_EINZEILIG } from './feld-stil.js';

interface DatePickerConfig {
  label?: string;
  helpText?: string;
  defaultValue?: string;
  required?: boolean;
  autoApply?: boolean;
}

export default function DatePickerElement({ element }: ElementProps) {
  const config = element.config as DatePickerConfig;
  const ctx = usePageContext();
  const { triggerReload } = useReloadContext();
  const inForm = useOptionalFormContext() !== null;
  const refName = element.ref_name;

  const resolvedDefault = resolveDefaultValue(ctx, config.defaultValue);
  const [value, setValue] = useState(resolvedDefault);

  // Register initial value on mount, unregister on unmount
  useEffect(() => {
    if (!refName) return;
    registerDate(refName, value, ctx);
    return () => {
      ctx.unregister(refName);
    };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  const handleChange = (newValue: string) => {
    setValue(newValue);
    if (!refName) return;
    registerDate(refName, newValue, ctx);
    if (config.autoApply !== false && !inForm) {
      triggerReload(refName, ctx.getTree().page.elements);
    }
  };
  useFollowParams(ctx, config.defaultValue, handleChange);
  useFollowActionValues(ctx, refName, (next) => {
    setValue(next);
    if (refName) registerDate(refName, next, ctx);
  });

  // The label belongs to the field: screen readers announce it, and a click puts the cursor inside.
  const controlId = useId();
  return (
    <div className="flex flex-col gap-1">
      {config.label && (
        <label htmlFor={controlId} className="text-sm font-medium text-gray-700 dark:text-gray-200">
          {config.label}
        </label>
      )}
      <input
        id={controlId}
        type="date"
        value={value}
        onChange={(e) => handleChange(e.target.value)}
        required={config.required}
        className={FELD_EINZEILIG}
      />
      {config.helpText && (
        <p className="text-xs text-gray-400 dark:text-gray-500">{config.helpText}</p>
      )}
    </div>
  );
}

function registerDate(refName: string, value: string, ctx: ReturnType<typeof usePageContext>) {
  // The same shape the server uses to prefill on first load (ADR 0161).
  ctx.register(refName, dateElementValue(value));
}
