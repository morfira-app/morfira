import { useState, useEffect } from 'react';
import { usePageContext } from '../../page-context/use-page-context.js';
import { useReloadContext } from '../../page-viewer/reload-context.js';
import { useOptionalFormContext } from '../form/form-context.js';
import { useAkzent } from '../akzent.js';
import type { ElementProps } from '../registry.js';

interface ToggleConfig {
  label?: string;
  helpText?: string;
  defaultOn?: boolean;
  /** Value published when on/off — pick '' for "off = no filter". */
  onValue?: string;
  offValue?: string;
  autoApply?: boolean;
}

// Boolean filter switch (E3): publishes a configurable string (onValue/offValue) under ref_name so
// dependents consume `${page.elements.<ref>.value}`. Default off value is '' (i.e. no filter).
export default function ToggleElement({ element }: ElementProps) {
  const config = element.config as ToggleConfig;
  const ctx = usePageContext();
  const { triggerReload } = useReloadContext();
  const inForm = useOptionalFormContext() !== null;
  const akzent = useAkzent();
  const refName = element.ref_name;

  const onValue = config.onValue ?? 'true';
  const offValue = config.offValue ?? '';
  const [on, setOn] = useState(config.defaultOn === true);

  useEffect(() => {
    if (!refName) return;
    ctx.register(refName, { value: on ? onValue : offValue, _type: 'toggle' });
    return () => {
      ctx.unregister(refName);
    };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  const handleToggle = () => {
    const next = !on;
    setOn(next);
    if (!refName) return;
    ctx.register(refName, { value: next ? onValue : offValue, _type: 'toggle' });
    if (config.autoApply === false || inForm) return;
    triggerReload(refName, ctx.getTree().page.elements);
  };

  return (
    <div className="flex items-center gap-2">
      <button
        type="button"
        role="switch"
        aria-checked={on}
        onClick={handleToggle}
        className={`relative inline-flex h-6 w-11 shrink-0 items-center rounded-full transition-colors focus:outline-none focus:ring-2 ${akzent('fokus')} ${
          on ? akzent('schalterAn') : 'bg-gray-300 dark:bg-gray-600'
        }`}
      >
        <span
          className={`inline-block h-4 w-4 transform rounded-full bg-white transition-transform ${
            on ? 'translate-x-6' : 'translate-x-1'
          }`}
        />
      </button>
      {config.label && (
        <label className="text-sm font-medium text-gray-700 dark:text-gray-200">
          {config.label}
        </label>
      )}
      {config.helpText && (
        <p className="text-xs text-gray-400 dark:text-gray-500">{config.helpText}</p>
      )}
    </div>
  );
}
