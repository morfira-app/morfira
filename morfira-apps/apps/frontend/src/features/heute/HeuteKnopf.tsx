import { useNavigate } from '@tanstack/react-router';
import { useTranslation } from 'react-i18next';
import { CalendarCheck } from 'lucide-react';

/**
 * The entry "Heute" (Today) in the header (ADR 0548) — next to Oversight: it shows what agents
 * have done and what is to be decided; "Heute" shows what the day starts with. No counter: what
 * is waiting is already counted by Oversight, and two numbers side by side would contradict each other.
 */
export function HeuteKnopf() {
  const { t } = useTranslation();
  const navigate = useNavigate();
  return (
    <button
      type="button"
      onClick={() => void navigate({ to: '/heute' })}
      aria-label={t('heute.titel')}
      title={t('heute.titel')}
      data-testid="heute-knopf"
      // The same 28 px surface as the other header buttons (ADR 0338).
      className="relative inline-flex h-7 w-7 items-center justify-center rounded text-kopf-symbol-leise transition-colors hover:bg-kopf-hover hover:text-kopf-text"
    >
      <CalendarCheck className="h-4 w-4" />
    </button>
  );
}
