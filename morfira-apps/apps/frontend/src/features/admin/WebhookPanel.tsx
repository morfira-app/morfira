import { useState } from 'react';
import { useQuery, useMutation, useQueryClient } from '@tanstack/react-query';
import { useTranslation } from 'react-i18next';

import { api } from '../../lib/api-client.js';
import { useConfirm } from '../shared/ConfirmProvider.js';
import { copyToClipboard } from '../../lib/clipboard.js';
import WebhookDeklaration from './WebhookDeklaration.js';
import WebhookZustellungen from './WebhookZustellungen.js';

/**
 * Generate/copy/revoke an action's inbound-webhook token (Phase 17).
 *
 * The server stores only the hash of the token (ADR 0179): retrieving the action only says
 * **whether** one is set (`has_webhook`). The plaintext exists exactly once — in the response to
 * “Generieren”/“Neu generieren” (generate/regenerate). The panel holds it until the page is left and says that
 * it will not be shown afterward; whoever loses it regenerates (as with the MCP accesses).
 *
 * Below it (ADR 0441), if the editor passes them in: the declaration from `config.webhook`
 * (signature verification, handshake, headers to workflows) and the latest deliveries.
 */
export function WebhookPanel({
  actionId,
  webhook,
  onWebhookChange,
  appSlug,
}: {
  actionId: number;
  /** The action's `config.webhook`, as the editor holds it — even an invalid one (ADR 0441, M1). */
  webhook?: unknown;
  /** For the link to the app's secrets. */
  appSlug?: string | undefined;
  /** New declaration (`undefined` = none) — it is saved with the action. */
  onWebhookChange?: (next: Record<string, unknown> | undefined) => void;
}) {
  const { t } = useTranslation();
  const confirm = useConfirm();
  const qc = useQueryClient();
  /** The freshly generated plaintext — only in the memory of this view, never retrievable again. */
  const [freshToken, setFreshToken] = useState<string | null>(null);

  const { data: hasWebhook } = useQuery({
    queryKey: ['action-webhook', actionId],
    queryFn: () => api.get<{ data: { has_webhook: boolean } }>(`/api/admin/actions/${actionId}`),
    select: (r) => r.data.has_webhook === true,
  });
  const refresh = () => void qc.invalidateQueries({ queryKey: ['action-webhook', actionId] });
  const gen = useMutation({
    mutationFn: () =>
      api.post<{ data: { webhookToken: string } }>(`/api/admin/actions/${actionId}/webhook`, {}),
    onSuccess: (res) => {
      setFreshToken(res.data.webhookToken);
      refresh();
    },
  });
  const revoke = useMutation({
    mutationFn: () => api.delete(`/api/admin/actions/${actionId}/webhook`),
    onSuccess: () => {
      setFreshToken(null);
      refresh();
    },
  });

  // “Neu generieren” (regenerate) invalidates the old address immediately — every sender that knows it runs
  // into nothing afterward. Hence the same confirmation as when revoking (ADR 0174).
  const askRegenerate = async () => {
    const ok = await confirm({
      text: t('actions.webhook.confirmRegenerate'),
      confirmLabel: t('actions.webhook.regenerate'),
    });
    if (ok) gen.mutate();
  };

  const askRevoke = async () => {
    const ok = await confirm({
      text: t('actions.webhook.confirmRevoke'),
      confirmLabel: t('actions.webhook.revoke'),
    });
    if (ok) revoke.mutate();
  };

  const url = freshToken ? `${window.location.origin}/api/hooks/${freshToken}` : '';
  const btn = 'px-3 py-1 text-xs rounded-lg transition-colors';

  return (
    <div className="px-3 py-2 rounded-lg bg-surface-sunken border border-edge text-xs">
      <h4 className="font-medium text-content-muted mb-1.5">{t('actions.webhook.title')}</h4>
      {hasWebhook || freshToken ? (
        <>
          {freshToken ? (
            <>
              <p className="font-medium text-content mb-1">{t('actions.webhook.tokenOnce')}</p>
              <code className="block break-all text-content-strong bg-surface border border-edge rounded px-2 py-1 mb-1">
                {url}
              </code>
              <p className="text-content-faint mb-2">{t('actions.webhook.hint')}</p>
            </>
          ) : (
            <p className="text-content-faint mb-2">{t('actions.webhook.isSet')}</p>
          )}
          <div className="flex gap-1">
            {freshToken && (
              <button
                onClick={() => void copyToClipboard(url)}
                className={`${btn} text-blue-600 dark:text-blue-400 hover:bg-blue-50 dark:hover:bg-blue-950/40`}
              >
                {t('common.copy')}
              </button>
            )}
            <button
              onClick={() => void askRegenerate()}
              className={`${btn} text-content-muted hover:bg-surface-muted`}
            >
              {t('actions.webhook.regenerate')}
            </button>
            <button
              onClick={() => void askRevoke()}
              className={`${btn} text-red-500 dark:text-red-400 hover:bg-red-50 dark:hover:bg-red-950/40`}
            >
              {t('actions.webhook.revoke')}
            </button>
          </div>
        </>
      ) : (
        <>
          <p className="text-content-faint mb-2">{t('actions.webhook.none')}</p>
          <button
            onClick={() => gen.mutate()}
            className={`${btn} text-blue-600 dark:text-blue-400 hover:bg-blue-50 dark:hover:bg-blue-950/40`}
          >
            {t('actions.webhook.generate')}
          </button>
        </>
      )}
      {onWebhookChange && (
        <WebhookDeklaration value={webhook} onChange={onWebhookChange} appSlug={appSlug} />
      )}
      {onWebhookChange && (hasWebhook || freshToken) && <WebhookZustellungen actionId={actionId} />}
    </div>
  );
}
