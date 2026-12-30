import type { KeyboardEvent, MouseEvent } from 'react';
import { useTranslation } from 'react-i18next';
import { useReferenceOptions } from '../reference-options.js';
import type { ReferenceTarget } from './table-edit.js';

/**
 * Choice of a related record in cell, draft row and create window (ADR 0641) — the counterpart of
 * the relation field in the `record-form`. The key of the record is stored, its display field shown.
 *
 * It stays operable while the list loads: a locked field would lose the focus the cell has just
 * given it, and with it Escape.
 */
export default function EditReferenceField({
  appId,
  target,
  value,
  valueLabel,
  onChange,
  className,
  disabled,
  autoFocus,
  onClick,
  onKeyDown,
}: {
  appId: number;
  /** From the data model; missing as long as it is not loaded. */
  target: ReferenceTarget | undefined;
  value: string;
  /** How the row already shows the current value — until the list knows it, or if it never does. */
  valueLabel?: string;
  onChange: (value: string) => void;
  className?: string;
  disabled?: boolean;
  autoFocus?: boolean;
  onClick?: (e: MouseEvent) => void;
  onKeyDown?: (e: KeyboardEvent) => void;
}) {
  const { t } = useTranslation();
  const collection = target?.collection ?? '';
  const { options, isLoading } = useReferenceOptions(appId, collection, target?.display ?? '');
  // A value the list does not know (target deleted, beyond the first records) must not silently
  // disappear — it stays visible as an entry of its own.
  const known = options.some((o) => o.key === value);
  // Passed on as `EditInput` does for every other input: the cell asks for the focus, because
  // somebody has just clicked into it.
  const common = { className, disabled, autoFocus, onClick, onKeyDown };

  return (
    <select value={value} onChange={(e) => onChange(e.target.value)} {...common}>
      <option value="">—</option>
      {value !== '' && !known && <option value={value}>{valueLabel || value}</option>}
      {options.map((o) => (
        <option key={o.key} value={o.key}>
          {o.label}
        </option>
      ))}
      {isLoading && (
        <option value="" disabled>
          {t('common.loading')}
        </option>
      )}
      {!isLoading && options.length === 0 && collection !== '' && (
        <option value="" disabled>
          {t('recordForm.referenceEmpty', { collection })}
        </option>
      )}
    </select>
  );
}
