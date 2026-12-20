import { useQuery } from '@tanstack/react-query';
import { useNavigate } from '@tanstack/react-router';
import { useTranslation } from 'react-i18next';
import { ShieldCheck } from 'lucide-react';

import { api } from '../../lib/api-client.js';

export const AUFSICHT_ZAEHLER_KEY = ['aufsicht', 'zaehler'] as const;

/**
 * The “Aufsicht” (Oversight) entry in the header (ADR 0424, E23): a counter of the open items — proposals
 * from agents, tasks, approvals across all apps. An open approval is not a message you
 * click away; that is why it appears here and not in the bell. The number is refreshed every minute and on
 * returning to the window.
 */
export function AufsichtKnopf() {
  const { t } = useTranslation();
  const navigate = useNavigate();
  const { data: offen = 0 } = useQuery({
    queryKey: AUFSICHT_ZAEHLER_KEY,
    queryFn: () => api.get<{ data: { offen: number } }>('/api/apps/aufsicht/zaehler'),
    select: (r) => r.data.offen,
    refetchInterval: 60_000,
    retry: false,
  });
  const titel = offen > 0 ? t('aufsicht.knopfOffen', { count: offen }) : t('aufsicht.titel');
  return (
    <button
      type="button"
      onClick={() => void navigate({ to: '/aufsicht' })}
      aria-label={titel}
      title={titel}
      data-testid="aufsicht-knopf"
      // The same 28 px area as the other header buttons (ADR 0338).
      className="relative inline-flex h-7 w-7 items-center justify-center rounded text-kopf-symbol-leise transition-colors hover:bg-kopf-hover hover:text-kopf-text"
    >
      <ShieldCheck className="h-4 w-4" />
      {offen > 0 && (
        <span
          className="absolute -top-0.5 -right-0.5 flex h-4 min-w-4 items-center justify-center rounded-full bg-amber-500 px-1 text-[10px] font-semibold text-white"
          data-testid="aufsicht-zaehler"
        >
          {offen > 9 ? '9+' : offen}
        </span>
      )}
    </button>
  );
}
