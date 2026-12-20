import { useState, useEffect, useRef, useId } from 'react';
import { usePageContext } from '../../page-context/use-page-context.js';
import { useReloadContext } from '../../page-viewer/reload-context.js';
import { resolveDefaultValue, useFollowActionValues, useFollowParams } from './default-value.js';
import { useOptionalFormContext } from '../form/form-context.js';
import type { ElementProps } from '../registry.js';
import { FELD_EINZEILIG } from './feld-stil.js';
import BarcodeScan, { scanMoeglich } from './BarcodeScan.js';

interface TextInputConfig {
  label?: string;
  helpText?: string;
  placeholder?: string;
  defaultValue?: string;
  required?: boolean;
  autoApply?: boolean;
  /** Debounce before dependents reload (ms) — avoids a request per keystroke. */
  debounceMs?: number;
  /**
   * Enter triggers this button (its `ref_name`) as if it had been clicked (ADR 0197). A search
   * field in which Enter does nothing is one where everyone first reaches for the mouse.
   */
  submitRef?: string;
  /**
   * Camera button next to the field that reads a barcode (U19, ADR 0400). A detected code acts
   * like a handheld scanner: it appears in the field and then triggers Enter (`submitRef`).
   */
  scan?: 'barcode';
}

// Free-text filter input (E3): publishes its value under the element's ref_name so other elements
// consume it as `${page.elements.<ref>.value}` and reload via the dependency graph. Mirrors the
// dropdown/datepicker input contract; typing is debounced so each keystroke does not refetch.
export default function TextInputElement({ element }: ElementProps) {
  const config = element.config as TextInputConfig;
  const ctx = usePageContext();
  const { triggerReload } = useReloadContext();
  const inForm = useOptionalFormContext() !== null;
  const refName = element.ref_name;

  const resolvedDefault = resolveDefaultValue(ctx, config.defaultValue);
  const [value, setValue] = useState(resolvedDefault);
  const timer = useRef<ReturnType<typeof setTimeout> | undefined>(undefined);

  useEffect(() => {
    if (!refName) return;
    ctx.register(refName, { value, _type: 'text' });
    return () => {
      ctx.unregister(refName);
      if (timer.current) clearTimeout(timer.current);
    };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  const handleChange = (next: string) => {
    setValue(next);
    if (!refName) return;
    ctx.register(refName, { value: next, _type: 'text' });
    if (config.autoApply === false || inForm) return;
    if (timer.current) clearTimeout(timer.current);
    const delay = config.debounceMs ?? 400;
    timer.current = setTimeout(() => {
      triggerReload(refName, ctx.getTree().page.elements);
    }, delay);
  };
  useFollowParams(ctx, config.defaultValue, handleChange);
  // A result of an action (`resultMappings`) appears in the field — e.g. “Daten laden” (load data) fills the form.
  useFollowActionValues(ctx, refName, (next) => {
    if (timer.current) clearTimeout(timer.current);
    setValue(next);
    if (refName) ctx.register(refName, { value: next, _type: 'text' });
  });

  // Clear after an action with `clearRefs` (ADR 0197) — the value in the context **and** in the field.
  useEffect(() => {
    if (!refName) return;
    return ctx.bus.on('element:clear', ({ refs }) => {
      if (!refs.includes(refName)) return;
      if (timer.current) clearTimeout(timer.current);
      setValue('');
      ctx.register(refName, { value: '', _type: 'text' });
    });
  }, [ctx, refName]);

  /** Enter: put the latest state into the context immediately — not only after the debounce — and trigger. */
  const absenden = (stand: string) => {
    if (!config.submitRef) return;
    if (refName) ctx.register(refName, { value: stand, _type: 'text' });
    ctx.bus.emit('element:submit', {
      refName: config.submitRef,
      ...(refName ? { source: refName } : {}),
    });
  };
  const handleKeyDown = (e: React.KeyboardEvent<HTMLInputElement>) => {
    if (e.key !== 'Enter' || !config.submitRef || e.nativeEvent.isComposing) return;
    e.preventDefault();
    absenden(value);
  };
  const scannen = config.scan === 'barcode' && scanMoeglich();

  // The label belongs to the field: screen readers announce it, and a click puts the cursor inside.
  const controlId = useId();
  const feld = () => (
    <input
      id={controlId}
      type="text"
      value={value}
      placeholder={config.placeholder}
      required={config.required}
      onChange={(e) => handleChange(e.target.value)}
      onKeyDown={handleKeyDown}
      {...(config.submitRef ? { enterKeyHint: 'go' as const } : {})}
      className={FELD_EINZEILIG}
    />
  );
  return (
    <div className="flex flex-col gap-1">
      {config.label && (
        <label htmlFor={controlId} className="text-sm font-medium text-gray-700 dark:text-gray-200">
          {config.label}
        </label>
      )}
      {config.scan === 'barcode' ? (
        <div className="flex items-stretch gap-2">
          <div className="min-w-0 flex-1">{feld()}</div>
          {scannen && (
            <BarcodeScan
              onCode={(code) => {
                handleChange(code);
                absenden(code);
              }}
            />
          )}
        </div>
      ) : (
        feld()
      )}
      {config.helpText && (
        <p className="text-xs text-gray-400 dark:text-gray-500">{config.helpText}</p>
      )}
    </div>
  );
}
