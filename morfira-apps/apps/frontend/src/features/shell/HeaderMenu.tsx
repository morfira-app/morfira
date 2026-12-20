import { useEffect, useRef, useState, type ReactNode } from 'react';

/**
 * A dropdown menu in the header bar (ADR 0338): a button, below it right-aligned the panel.
 *
 * Closes on a click beside it and with Escape. `children` gets `schliesse` (close), so that an
 * entry that leads elsewhere (page, dialog) closes the menu behind it. Entries that only switch a
 * value (light/dark, language) leave it open — one should see the effect.
 */
export function HeaderMenu({
  label,
  knopf,
  knopfClassName,
  testId,
  breite = 'w-56',
  children,
}: {
  /** Tooltip and name for screen readers. */
  label: string;
  knopf: ReactNode;
  knopfClassName: string;
  testId: string;
  breite?: string;
  children: (schliesse: () => void) => ReactNode;
}) {
  const [offen, setOffen] = useState(false);
  const huelle = useRef<HTMLDivElement | null>(null);

  useEffect(() => {
    if (!offen) return;
    const daneben = (e: MouseEvent) => {
      if (huelle.current && !huelle.current.contains(e.target as Node)) setOffen(false);
    };
    const taste = (e: KeyboardEvent) => e.key === 'Escape' && setOffen(false);
    document.addEventListener('mousedown', daneben);
    document.addEventListener('keydown', taste);
    return () => {
      document.removeEventListener('mousedown', daneben);
      document.removeEventListener('keydown', taste);
    };
  }, [offen]);

  return (
    <div ref={huelle} className="relative">
      <button
        type="button"
        onClick={() => setOffen((o) => !o)}
        aria-expanded={offen}
        aria-haspopup="menu"
        title={label}
        aria-label={label}
        data-testid={testId}
        className={knopfClassName}
      >
        {knopf}
      </button>
      {offen && (
        <div
          role="menu"
          data-testid={`${testId}-feld`}
          className={`absolute right-0 z-40 mt-1 ${breite} rounded-md border border-edge bg-surface py-1 shadow-lg`}
        >
          {children(() => setOffen(false))}
        </div>
      )}
    </div>
  );
}

/** An entry in the header bar menu: icon and text, one row. */
export function HeaderMenuItem({
  icon,
  label,
  onClick,
  testId,
  gefahr = false,
}: {
  icon: ReactNode;
  label: string;
  onClick: () => void;
  testId: string;
  gefahr?: boolean;
}) {
  return (
    <button
      type="button"
      role="menuitem"
      onClick={onClick}
      data-testid={testId}
      className={[
        'flex w-full items-center gap-2 px-3 py-1.5 text-left text-sm hover:bg-surface-muted',
        gefahr ? 'text-red-600 dark:text-red-400' : 'text-content',
      ].join(' ')}
    >
      {icon}
      {label}
    </button>
  );
}
