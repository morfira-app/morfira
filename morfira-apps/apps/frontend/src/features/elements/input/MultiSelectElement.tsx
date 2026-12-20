import { useState, useEffect, useId } from 'react';
import { usePageContext } from '../../page-context/use-page-context.js';
import { useReloadContext } from '../../page-viewer/reload-context.js';
import { useOptionalFormContext } from '../form/form-context.js';
import type { ElementProps } from '../registry.js';
import { FELD_KLASSE } from './feld-stil.js';

interface SelectOption {
  value: string;
  label: string;
}

interface MultiSelectConfig {
  label?: string;
  helpText?: string;
  autoApply?: boolean;
  staticData?: SelectOption[];
  size?: number;
}

export default function MultiSelectElement({ element }: ElementProps) {
  const config = element.config as MultiSelectConfig;
  const ctx = usePageContext();
  const { triggerReload } = useReloadContext();
  const inForm = useOptionalFormContext() !== null;
  const refName = element.ref_name;

  const [values, setValues] = useState<string[]>([]);
  const options: SelectOption[] = config.staticData ?? [];

  useEffect(() => {
    if (!refName) return;
    ctx.register(refName, { value: values[0] ?? null, _type: 'multiselect', selectedRows: values });
    return () => {
      ctx.unregister(refName);
    };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  const handleChange = (e: React.ChangeEvent<HTMLSelectElement>) => {
    const selected = Array.from(e.target.selectedOptions, (o) => o.value);
    setValues(selected);
    if (!refName) return;
    ctx.register(refName, {
      value: selected[0] ?? null,
      _type: 'multiselect',
      selectedRows: selected,
    });
    if (config.autoApply !== false && !inForm) {
      triggerReload(refName, ctx.getTree().page.elements);
    }
  };

  // The label belongs to the field: screen readers announce it, and a click puts the cursor inside.
  const controlId = useId();
  return (
    <div className="flex flex-col gap-1">
      {config.label && (
        <label htmlFor={controlId} className="text-sm font-medium text-gray-700 dark:text-gray-200">
          {config.label}
        </label>
      )}
      <select
        id={controlId}
        multiple
        value={values}
        onChange={handleChange}
        size={config.size ?? 5}
        className={FELD_KLASSE}
      >
        {options.map((opt) => (
          <option key={opt.value} value={opt.value}>
            {opt.label}
          </option>
        ))}
      </select>
      {config.helpText && (
        <p className="text-xs text-gray-400 dark:text-gray-500">{config.helpText}</p>
      )}
    </div>
  );
}
