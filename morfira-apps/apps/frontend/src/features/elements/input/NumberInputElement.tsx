import { useState, useEffect, useRef, useId } from 'react';
import { usePageContext } from '../../page-context/use-page-context.js';
import { useReloadContext } from '../../page-viewer/reload-context.js';
import { resolveDefaultValue, useFollowActionValues, useFollowParams } from './default-value.js';
import { useOptionalFormContext } from '../form/form-context.js';
import type { ElementProps } from '../registry.js';
import { FELD_EINZEILIG } from './feld-stil.js';

interface NumberInputConfig {
  label?: string;
  helpText?: string;
  placeholder?: string;
  defaultValue?: string;
  min?: number;
  max?: number;
  step?: number;
  required?: boolean;
  autoApply?: boolean;
  debounceMs?: number;
}

// Numeric filter input (E3): publishes its value under ref_name for `${page.elements.<ref>.value}`.
// Same debounced-reload contract as the text input; min/max/step drive the native number field.
export default function NumberInputElement({ element }: ElementProps) {
  const config = element.config as NumberInputConfig;
  const ctx = usePageContext();
  const { triggerReload } = useReloadContext();
  const inForm = useOptionalFormContext() !== null;
  const refName = element.ref_name;

  const resolvedDefault = resolveDefaultValue(ctx, config.defaultValue);
  const [value, setValue] = useState(resolvedDefault);
  const timer = useRef<ReturnType<typeof setTimeout> | undefined>(undefined);

  useEffect(() => {
    if (!refName) return;
    ctx.register(refName, { value, _type: 'number' });
    return () => {
      ctx.unregister(refName);
      if (timer.current) clearTimeout(timer.current);
    };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  const handleChange = (next: string) => {
    setValue(next);
    if (!refName) return;
    ctx.register(refName, { value: next, _type: 'number' });
    if (config.autoApply === false || inForm) return;
    if (timer.current) clearTimeout(timer.current);
    const delay = config.debounceMs ?? 400;
    timer.current = setTimeout(() => {
      triggerReload(refName, ctx.getTree().page.elements);
    }, delay);
  };
  useFollowParams(ctx, config.defaultValue, handleChange);
  useFollowActionValues(ctx, refName, (next) => {
    if (timer.current) clearTimeout(timer.current);
    setValue(next);
    if (refName) ctx.register(refName, { value: next, _type: 'number' });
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
        type="number"
        value={value}
        placeholder={config.placeholder}
        required={config.required}
        min={config.min}
        max={config.max}
        step={config.step}
        onChange={(e) => handleChange(e.target.value)}
        className={FELD_EINZEILIG}
      />
      {config.helpText && (
        <p className="text-xs text-gray-400 dark:text-gray-500">{config.helpText}</p>
      )}
    </div>
  );
}
