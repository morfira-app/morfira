import { useState, useEffect, useId } from 'react';
import { useTranslation } from 'react-i18next';
import { useQuery } from '@tanstack/react-query';
import { usePageContext } from '../../page-context/use-page-context.js';
import { useResolvedTemplate } from '../../page-context/use-element-value.js';
import { useReloadContext } from '../../page-viewer/reload-context.js';
import { resolveDefaultValue, useFollowActionValues, useFollowParams } from './default-value.js';
import { useOptionalFormContext } from '../form/form-context.js';
import { api } from '../../../lib/api-client.js';
import type { ElementProps } from '../registry.js';
import { FELD_EINZEILIG } from './feld-stil.js';

interface SelectOption {
  value: string;
  label: string;
}

interface DropdownConfig {
  label?: string;
  helpText?: string;
  defaultValue?: string;
  required?: boolean;
  autoApply?: boolean;
  staticData?: SelectOption[];
  placeholder?: string;
  /**
   * Column of the data source that supplies the **value** — and the one that labels it.
   *
   * Without it the element guessed: `value ?? id` as the value, `label ?? name ?? …` as the text.
   * That works as long as the source happens to be named that way. As soon as a service expects
   * something else — Core's setups are addressed by their **slug** but also carry an `id` — the
   * field silently sent the wrong identifier. The selection looked right, the request went nowhere.
   *
   * The names are the same as for `optionsSource` of the table and the form (ADR 0072) —
   * a third vocabulary for the same thing would be the mistake.
   */
  valueField?: string;
  labelField?: string;
}

export default function DropdownElement({ element, appId, pageId }: ElementProps) {
  const { t } = useTranslation();
  const config = element.config as DropdownConfig;
  const ctx = usePageContext();
  const { triggerReload } = useReloadContext();
  const inForm = useOptionalFormContext() !== null;
  const refName = element.ref_name;

  const resolvedDefault = resolveDefaultValue(ctx, config.defaultValue);
  const [value, setValue] = useState(resolvedDefault);

  // Load dynamic options from any data source (sql/api/record/…) — Resolve runs all types.
  const hasDynamicSource = !!element.data_source && !config.staticData;
  // The **resolved** state of the source belongs in the key: if it hangs on another field
  // (`…&key=${page.elements.feld.value}`), the selection asks again as soon as that field changes.
  // Before, the key hung only on the element ID — the values for the chosen property arrived from
  // the server and never reached the selection (visual check 2026-10-02, ADR 0197).
  const quellStand = useResolvedTemplate(
    hasDynamicSource ? JSON.stringify(element.data_source) : ''
  );
  const { data: dynamicRows } = useQuery({
    queryKey: ['dropdown-opts', element.id, appId, pageId, quellStand],
    queryFn: () =>
      api.post<{ data: Record<number, unknown[]> }>(`/api/apps/${appId}/pages/${pageId}/resolve`, {
        elementIds: [element.id],
        elements: ctx.getTree().page.elements,
        params: ctx.getTree().params,
        flow: ctx.getTree().flow,
      }),
    enabled: hasDynamicSource,
    staleTime: 30_000,
    select: (res) => res.data[element.id] as Record<string, unknown>[] | undefined,
  });

  const options: SelectOption[] =
    config.staticData ??
    dynamicRows?.map((r) => {
      // Named columns win; without them it stays with the previous guessing.
      const wert = config.valueField ? r[config.valueField] : (r['value'] ?? r['id']);
      const text = config.labelField
        ? r[config.labelField]
        : (r['label'] ?? r['name'] ?? r['value'] ?? r['id']);
      return { value: String(wert ?? ''), label: String(text ?? wert ?? '') };
    }) ??
    [];

  // Register on mount
  useEffect(() => {
    if (!refName) return;
    const opt = options.find((o) => o.value === value);
    ctx.register(refName, {
      value,
      _type: 'select',
      ...(opt?.label !== undefined ? { label: opt.label } : {}),
    });
    return () => {
      ctx.unregister(refName);
    };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  const handleChange = (newValue: string) => {
    setValue(newValue);
    if (!refName) return;
    const opt = options.find((o) => o.value === newValue);
    ctx.register(refName, {
      value: newValue,
      _type: 'select',
      ...(opt?.label !== undefined ? { label: opt.label } : {}),
    });
    if (config.autoApply !== false && !inForm) {
      triggerReload(refName, ctx.getTree().page.elements);
    }
  };
  useFollowParams(ctx, config.defaultValue, handleChange);
  useFollowActionValues(ctx, refName, (next) => {
    setValue(next);
    if (!refName) return;
    const opt = options.find((o) => o.value === next);
    ctx.register(refName, {
      value: next,
      _type: 'select',
      ...(opt?.label !== undefined ? { label: opt.label } : {}),
    });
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
      <select
        id={controlId}
        value={value}
        onChange={(e) => handleChange(e.target.value)}
        required={config.required}
        className={FELD_EINZEILIG}
      >
        {config.required ? (
          // A required field has no "nothing" to go back to, but it starts there: without an entry
          // for it the browser shows the first option as if it were chosen, while the value stays
          // empty — the run was refused, and the displayed option could not even be picked, because
          // choosing what is already shown fires no event (ADR 0639).
          value === '' && (
            <option value="" disabled>
              {config.placeholder ?? t('dropdown.chooseOption')}
            </option>
          )
        ) : (
          <option value="">{config.placeholder ?? t('dropdown.allOption')}</option>
        )}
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
