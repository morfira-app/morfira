import type { KeyboardEvent, MouseEvent } from 'react';
import { useAkzent } from '../akzent.js';
import EditReferenceField from './EditReferenceField.js';
import EditSelectField from './EditSelectField.js';
import { toDateInputValue } from './cell-date.js';
import { fromDatetimeLocal, toDatetimeLocal, type RuntimeEdit } from './table-edit.js';

/**
 * The input field of an editable column — **once**.
 *
 * The same case distinction (choice · relation · checkbox · multi-line · timestamp · single-line,
 * the latter with `number`/`date` type) stood in three places until now: in the cell (`EditableCell`), in the
 * “Neue Zeile” (new row) window (`AddRowModal`) and — with inline creation — almost a third time.
 * Three copies means: a new input type is followed up in two and forgotten in the third.
 *
 * Deliberately without state of its own: the caller holds the value. The cell saves on leaving the
 * field, the create form collects until submitting — the same presentation, two flows.
 * The draft row also collects, but has an Enter key: it turns `commitOnLeave` off,
 * otherwise even the Tab key into the second field would commit the half row (ADR 0261).
 */
export default function EditInput({
  appId,
  edit,
  value,
  valueLabel,
  onChange,
  onCommit,
  onCancel,
  className,
  disabled,
  autoFocus,
  placeholder,
  rows = 2,
  onClick,
  commitOnLeave = true,
}: {
  /** The app whose records a relation offers. */
  appId: number;
  edit: RuntimeEdit;
  value: string;
  /** Relation only: how the row already shows the current value (see `EditReferenceField`). */
  valueLabel?: string;
  onChange: (value: string) => void;
  /**
   * Complete: Enter (except in the multi-line field) or leaving the field. Choice and
   * checkbox report the choice themselves — there the change is already the completion.
   */
  onCommit?: (value: string) => void;
  /**
   * Also completes on leaving the field or on a choice (default). `false` lets only Enter
   * complete — for inputs that belong to a row with several fields.
   */
  commitOnLeave?: boolean;
  onCancel?: () => void;
  className?: string;
  disabled?: boolean;
  autoFocus?: boolean;
  placeholder?: string;
  rows?: number;
  onClick?: (e: MouseEvent) => void;
}) {
  const akzent = useAkzent();
  const leave = commitOnLeave ? onCommit : undefined;
  const keyDown = (e: KeyboardEvent) => {
    if (e.key === 'Escape') onCancel?.();
    if (e.key === 'Enter' && edit.inputType !== 'textarea') onCommit?.(value);
  };

  const common = {
    disabled,
    autoFocus,
    onClick,
    onKeyDown: keyDown,
    ...(placeholder !== undefined ? { placeholder } : {}),
  };

  if (edit.inputType === 'select' || edit.inputType === 'autocomplete') {
    return (
      <EditSelectField
        edit={edit}
        value={value}
        onChange={(v) => {
          onChange(v);
          leave?.(v);
        }}
        {...(className !== undefined ? { className } : {})}
        {...(disabled !== undefined ? { disabled } : {})}
        {...(autoFocus !== undefined ? { autoFocus } : {})}
        searchable={edit.inputType === 'autocomplete'}
        {...(onCancel ? { onCancel } : {})}
        {...(onClick ? { onClick } : {})}
        onKeyDown={keyDown}
      />
    );
  }

  if (edit.inputType === 'reference') {
    return (
      <EditReferenceField
        appId={appId}
        target={edit.reference}
        value={value}
        {...(valueLabel !== undefined ? { valueLabel } : {})}
        onChange={(v) => {
          onChange(v);
          leave?.(v);
        }}
        {...(className !== undefined ? { className } : {})}
        {...(disabled !== undefined ? { disabled } : {})}
        {...(autoFocus !== undefined ? { autoFocus } : {})}
        {...(onClick ? { onClick } : {})}
        onKeyDown={keyDown}
      />
    );
  }

  if (edit.inputType === 'checkbox') {
    return (
      <input
        {...common}
        type="checkbox"
        checked={value === 'true' || value === '1'}
        onChange={(e) => {
          const next = e.target.checked ? 'true' : 'false';
          onChange(next);
          leave?.(next);
        }}
        className={`h-3.5 w-3.5 ${akzent('haken')}`}
      />
    );
  }

  if (edit.inputType === 'textarea') {
    return (
      <textarea
        {...common}
        value={value}
        onChange={(e) => onChange(e.target.value)}
        {...(leave ? { onBlur: () => leave(value) } : {})}
        rows={rows}
        className={`${className ?? ''} resize-none`}
      />
    );
  }

  if (edit.inputType === 'datetime') {
    // The value stays an ISO timestamp; only the field speaks local time.
    return (
      <input
        {...common}
        type="datetime-local"
        value={toDatetimeLocal(value)}
        onChange={(e) => onChange(fromDatetimeLocal(e.target.value))}
        {...(leave ? { onBlur: () => leave(value) } : {})}
        className={className}
      />
    );
  }

  if (edit.inputType === 'date') {
    // A date field shows only `JJJJ-MM-TT` (YYYY-MM-DD); a `13.02.2018` would otherwise stand empty in it (ADR 0266).
    return (
      <input
        {...common}
        type="date"
        value={toDateInputValue(value)}
        onChange={(e) => onChange(e.target.value)}
        {...(leave ? { onBlur: () => leave(value) } : {})}
        className={className}
      />
    );
  }

  return (
    <input
      {...common}
      type={edit.inputType === 'number' ? 'number' : 'text'}
      value={value}
      onChange={(e) => onChange(e.target.value)}
      {...(leave ? { onBlur: () => leave(value) } : {})}
      className={className}
    />
  );
}
