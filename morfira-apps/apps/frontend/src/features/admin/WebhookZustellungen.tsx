import { useQuery } from '@tanstack/react-query';
import { useTranslation } from 'react-i18next';

import { api } from '../../lib/api-client.js';
import { useFormatLocale } from '../../lib/format-locale.js';

interface Zustellung {
  name: 'webhook:received' | 'webhook:rejected' | 'webhook:handshake';
  reason: string | null;
  bodyVerified: boolean | null;
  createdAt: string;
}

/** i18n key per event — a colon in the key would break the i18next namespace. */
const EREIGNIS_SCHLUESSEL: Record<Zustellung['name'], string> = {
  'webhook:received': 'deliveryReceived',
  'webhook:rejected': 'deliveryRejected',
  'webhook:handshake': 'deliveryHandshake',
};

/**
 * The latest deliveries to an action's webhook (ADR 0441): accepted (with or without
 * signature verification), rejected with a reason, or answered as a handshake — from the event log.
 * Only the admin sees the reason for a rejection; the sender received “Webhook rejected”.
 */
export default function WebhookZustellungen({ actionId }: { actionId: number }) {
  const { t } = useTranslation();
  const { locale } = useFormatLocale();
  const { data, refetch, isFetching } = useQuery({
    queryKey: ['action-webhook-deliveries', actionId],
    queryFn: () =>
      api.get<{ data: Zustellung[] }>(`/api/admin/actions/${actionId}/webhook/deliveries`),
    select: (r) => (Array.isArray(r.data) ? r.data : []),
  });

  const zeilen = data ?? [];
  return (
    <div className="mt-2 pt-2 border-t border-edge">
      <div className="flex items-center justify-between mb-1">
        <h5 className="font-medium text-content-muted">{t('actions.webhook.deliveriesTitle')}</h5>
        {/* Deliveries come from outside, without the page learning of it (ADR 0441, addendum K6). */}
        <button
          type="button"
          onClick={() => void refetch()}
          disabled={isFetching}
          className="px-2 py-0.5 rounded text-blue-600 dark:text-blue-400 hover:bg-blue-50 dark:hover:bg-blue-950/40 disabled:opacity-50"
        >
          {t('actions.webhook.deliveriesRefresh')}
        </button>
      </div>
      {zeilen.length === 0 ? (
        <p className="text-content-faint">{t('actions.webhook.deliveriesNone')}</p>
      ) : (
        <ul className="space-y-0.5" data-testid="webhook-zustellungen">
          {zeilen.map((z, i) => {
            const abgelehnt = z.name === 'webhook:rejected';
            const art =
              z.name === 'webhook:received' && z.bodyVerified === true
                ? t('actions.webhook.deliveryReceivedVerified')
                : t(`actions.webhook.${EREIGNIS_SCHLUESSEL[z.name] ?? 'deliveryReceived'}`);
            return (
              <li key={`${z.createdAt}-${i}`} className="flex flex-wrap gap-x-1.5">
                <span className="text-content-faint tabular-nums">
                  {new Date(z.createdAt).toLocaleString(locale)}
                </span>
                <span
                  className={
                    abgelehnt
                      ? 'text-red-600 dark:text-red-400'
                      : 'text-green-700 dark:text-green-400'
                  }
                >
                  {art}
                </span>
                {abgelehnt && z.reason && (
                  <span className="text-content-muted">
                    {t(`actions.webhook.reason.${z.reason}`, {
                      defaultValue: t('actions.webhook.reason.unknown'),
                    })}
                  </span>
                )}
              </li>
            );
          })}
        </ul>
      )}
    </div>
  );
}
