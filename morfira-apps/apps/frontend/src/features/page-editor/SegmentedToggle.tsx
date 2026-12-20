interface Option<V extends string> {
  value: V;
  label: string;
  /** Set ⇒ this choice is not possible right now; the text says why. */
  disabledTitle?: string;
}

interface Props<V extends string> {
  label: string;
  options: Option<V>[];
  value: V;
  onChange: (value: V) => void;
  /** Width of the label on the left — matching the number fields next to it. */
  labelClassName?: string;
}

/**
 * Toggle made of buttons side by side for a choice among a few fixed options —
 * in the page builder for the size modes of an element and the page height (ADR 0187). Marked up as a
 * `radiogroup` so that screen readers recognize the choice as one.
 */
export default function SegmentedToggle<V extends string>({
  label,
  options,
  value,
  onChange,
  labelClassName = 'w-12 shrink-0',
}: Props<V>) {
  return (
    <div className="flex items-center gap-1.5 text-xs text-content-muted">
      <span className={labelClassName}>{label}</span>
      <div role="radiogroup" aria-label={label} className="flex flex-1 rounded border border-edge">
        {options.map((option) => {
          const selected = option.value === value;
          const disabled = option.disabledTitle !== undefined && !selected;
          return (
            <button
              key={option.value}
              type="button"
              role="radio"
              aria-checked={selected}
              disabled={disabled}
              title={disabled ? option.disabledTitle : undefined}
              onClick={() => onChange(option.value)}
              className={[
                'flex-1 px-1.5 py-1 first:rounded-l last:rounded-r transition-colors',
                selected
                  ? 'bg-blue-600 text-white'
                  : 'bg-surface text-content-muted hover:bg-surface-muted',
                disabled ? 'cursor-not-allowed opacity-50 hover:bg-surface' : '',
              ].join(' ')}
            >
              {option.label}
            </button>
          );
        })}
      </div>
    </div>
  );
}
