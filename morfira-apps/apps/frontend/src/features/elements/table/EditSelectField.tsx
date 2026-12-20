import type { KeyboardEvent, MouseEvent } from 'react';
import { useElementValue } from '../../page-context/use-element-value.js';
import SearchableSelect from './SearchableSelect.js';
import { optionsFromValue, type EditConfigDef, type SelectOption } from './table-edit.js';

/**
 * Shared select for the table edit inputs (T4). Options are either static
 * (`edit.options`) or dynamic from another page element's value (`edit.optionsSource`),
 * resolved reactively via `useElementValue` — so the dropdown follows the source
 * element's reloads. Übergeben wird der **ganze** Element-Wert: Die Zeilen stehen unter
 * `rows`, `value` trägt bei einer Tabelle nur die ausgewählte Zeile. Built as a component (not a hook) so callers can render it inside
 * a `.map` without violating the rules of hooks. With `searchable` (inputType `autocomplete`,
 * T6) it renders the type-to-filter `SearchableSelect` instead of a native `<select>`.
 */
export default function EditSelectField({
  edit,
  value,
  onChange,
  className,
  disabled,
  autoFocus,
  emptyLabel = '—',
  searchable,
  onClick,
  onKeyDown,
  onCancel,
}: {
  edit: EditConfigDef;
  value: string;
  onChange: (value: string) => void;
  className?: string;
  disabled?: boolean;
  autoFocus?: boolean;
  emptyLabel?: string;
  searchable?: boolean;
  onClick?: (e: MouseEvent) => void;
  onKeyDown?: (e: KeyboardEvent) => void;
  onCancel?: () => void;
}) {
  const sourceValue = useElementValue(edit.optionsSource?.ref ?? null);
  const options: SelectOption[] = edit.optionsSource
    ? optionsFromValue(sourceValue, edit.optionsSource)
    : (edit.options ?? []).map((o) => ({ value: o, label: o }));

  if (searchable) {
    return (
      <SearchableSelect
        options={options}
        value={value}
        onChange={onChange}
        {...(className !== undefined ? { className } : {})}
        {...(disabled !== undefined ? { disabled } : {})}
        {...(autoFocus !== undefined ? { autoFocus } : {})}
        {...(onCancel ? { onCancel } : {})}
      />
    );
  }

  return (
    <select
      value={value}
      onChange={(e) => onChange(e.target.value)}
      className={className}
      disabled={disabled}
      autoFocus={autoFocus}
      onClick={onClick}
      onKeyDown={onKeyDown}
    >
      <option value="">{emptyLabel}</option>
      {options.map((o) => (
        <option key={o.value} value={o.value}>
          {o.label}
        </option>
      ))}
    </select>
  );
}
