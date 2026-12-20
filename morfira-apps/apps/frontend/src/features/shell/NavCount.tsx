/**
 * Subtle counter on a menu entry (ADR 0098) — on pages of the app, on Administration entries and on
 * the entries into the Administration (ADR 0432). Visible only if there is something to do: a “0”
 * is not information but noise.
 */
export default function NavCount({
  value,
  label,
  className = '',
}: {
  value: number | null | undefined;
  label: string;
  className?: string;
}) {
  if (!value || value <= 0) return null;
  return (
    <span
      title={label}
      aria-label={label}
      className={`shrink-0 rounded-full bg-amber-500 px-1.5 py-px text-[10px] font-semibold text-white ${className}`}
    >
      {value}
    </span>
  );
}
