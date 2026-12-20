import { useState } from 'react';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { useTranslation } from 'react-i18next';
import { useFormatLocale } from '../../lib/format-locale.js';
import type {
  ConnectorOAuthStart,
  ConnectorOAuthStatus,
  ConnectorOAuthVorschau,
} from '@morfira/zod-schemas';

import { api, ApiClientError } from '../../lib/api-client.js';
import { copyToClipboard } from '../../lib/clipboard.js';
import { useConfirm } from '../shared/ConfirmProvider.js';
import {
  grundSatz,
  merkeRueckweg,
  verbindenFehlerSatz,
  type VerbindenFehler,
} from './connector-oauth.js';
import { apiErrorLine } from '../../lib/api-error-text.js';

/**
 * The connection of a connector with an account on the remote system (`oauth2_user`, ADR 0442) — in the
 * list under the connector: state (connected as …, since …, by …; reconnecting needed), the
 * callback address to copy, and “Verbinden”/“Neu verbinden”/“Trennen” (connect/reconnect/disconnect). Connecting leads the browser
 * to the provider; it comes back via the callback page (`ConnectorOAuthCallback`).
 */
export default function OAuth2UserConnection({
  connectorId,
  name,
  editable,
}: {
  connectorId: number;
  name: string;
  /** Inherited (global) connectors are connected only on the instance level. */
  editable: boolean;
}) {
  const { t } = useTranslation();
  const { locale } = useFormatLocale();
  const confirm = useConfirm();
  const qc = useQueryClient();
  const [meldung, setMeldung] = useState<{ ok: boolean; text: string } | null>(null);
  const [kopiert, setKopiert] = useState<boolean | null>(null);

  const queryKey = ['connector-oauth', connectorId];
  const { data: status } = useQuery({
    queryKey,
    queryFn: () =>
      api.get<{ data: ConnectorOAuthStatus }>(`/api/admin/http-connectors/${connectorId}/oauth`),
    select: (r) => r.data,
  });

  const fehlerText = (err: unknown) =>
    err instanceof ApiClientError && err.code === 'CONNECTOR_OAUTH_FAILED'
      ? verbindenFehlerSatz((err.details ?? {}) as VerbindenFehler, t)
      : apiErrorLine(err, t);

  // First the preview (without `state`, N6), then the confirmation with all hosts (M1, N1), only afterward
  // does connecting begin on the server.
  const start = useMutation({
    mutationFn: async () => {
      const v = await api.get<{ data: ConnectorOAuthVorschau }>(
        `/api/admin/http-connectors/${connectorId}/oauth/vorschau`
      );
      const ok = await confirm({
        text: [
          t('connectorOAuth.confirmJump', {
            authorizeHost: v.data.authorizeHost,
            tokenHost: v.data.tokenHost,
          }),
          v.data.revocationHost
            ? t(
                v.data.publicClient
                  ? 'connectorOAuth.confirmRevocationPublic'
                  : 'connectorOAuth.confirmRevocation',
                { host: v.data.revocationHost }
              )
            : t('connectorOAuth.confirmNoRevocation'),
          v.data.issuer ? t('connectorOAuth.confirmIssuer', { issuer: v.data.issuer }) : '',
          v.data.publicClient ? t('connectorOAuth.confirmPublicClient') : '',
        ]
          .filter(Boolean)
          .join(' '),
        confirmLabel: t('connectorOAuth.confirmJumpLabel'),
        tone: 'neutral',
      });
      if (!ok) return null;
      return api.post<{ data: ConnectorOAuthStart }>(
        `/api/admin/http-connectors/${connectorId}/oauth/start`,
        {}
      );
    },
    onSuccess: (r) => {
      if (!r) return;
      merkeRueckweg(`${window.location.pathname}${window.location.search}`);
      window.location.assign(r.data.authorizeUrl);
    },
    onError: (err) => setMeldung({ ok: false, text: fehlerText(err) }),
  });

  const trennen = useMutation({
    mutationFn: () =>
      api.delete<{ data: { revoked: string } }>(`/api/admin/http-connectors/${connectorId}/oauth`),
    onSuccess: (r) => {
      // Not revoked (failed, no address): no success in green — the access still applies there (N3).
      setMeldung({
        ok: r.data.revoked === 'yes' || r.data.revoked === 'no',
        text: t(`connectorOAuth.disconnected.${r.data.revoked}`),
      });
      void qc.invalidateQueries({ queryKey });
    },
    onError: (err) => setMeldung({ ok: false, text: fehlerText(err) }),
  });

  const fragTrennen = async () => {
    const ok = await confirm({
      text: t('connectorOAuth.disconnectConfirm', { name }),
      confirmLabel: t('connectorOAuth.disconnect'),
    });
    if (ok) trennen.mutate();
  };

  if (!status) return null;
  const datum = (iso?: string) => (iso ? new Date(iso).toLocaleString(locale) : '');
  const konto =
    status.account?.source === 'id_token' && status.account.label
      ? t(
          status.account.tls
            ? 'connectorOAuth.accountFromProvider'
            : 'connectorOAuth.accountUnverified',
          {
            account: status.account.label,
          }
        )
      : t('connectorOAuth.accountUnknown');
  const btn = 'px-3 py-1 text-xs rounded-lg transition-colors disabled:opacity-50';

  return (
    <div
      className="sticky left-0 w-[min(100%,calc(100vw-3rem))] max-w-[calc(100vw-3rem)] whitespace-normal break-words px-4 pb-3 text-xs space-y-2"
      data-testid={`connector-oauth-${connectorId}`}
    >
      {status.state === 'not_connected' && (
        <p className="text-amber-700 dark:text-amber-300" data-testid="connector-oauth-state">
          {t('connectorOAuth.state.not_connected')}
        </p>
      )}
      {status.state === 'connected' && (
        <p className="text-green-700 dark:text-green-300" data-testid="connector-oauth-state">
          {t('connectorOAuth.state.connected', {
            account: konto,
            since: datum(status.connectedAt),
            by: status.connectedBy ?? '',
          })}
          {!status.hasRefreshToken && ` · ${t('connectorOAuth.noRefreshToken')}`}
        </p>
      )}
      {status.revocationChanged && (
        <p className="text-amber-700 dark:text-amber-300" data-testid="connector-oauth-revocation">
          {t('connectorOAuth.revocationChanged', {
            bound: status.revocationUrlBound ?? status.revocationHostBound ?? '—',
            configured: status.revocationUrlConfigured ?? status.revocationHostConfigured ?? '—',
          })}
        </p>
      )}
      {status.state === 'reconnect_required' && (
        <p className="text-red-600 dark:text-red-400" data-testid="connector-oauth-state">
          {t('connectorOAuth.state.reconnect_required', { reason: grundSatz(status, t) })}
        </p>
      )}
      <div className="flex flex-wrap items-center gap-2">
        <span className="text-content-muted">{t('connectorOAuth.redirectUri')}</span>
        <code className="font-mono text-content break-all" data-testid="connector-oauth-redirect">
          {status.redirectUri}
        </code>
        <button
          type="button"
          onClick={() => void copyToClipboard(status.redirectUri).then(setKopiert)}
          className={`${btn} text-content-muted hover:bg-surface-muted`}
        >
          {t('connectorOAuth.copy')}
        </button>
        {kopiert !== null && (
          <span
            className={
              kopiert ? 'text-green-600 dark:text-green-400' : 'text-red-500 dark:text-red-400'
            }
          >
            {kopiert ? t('connectorOAuth.copied') : t('connectorOAuth.copyFailed')}
          </span>
        )}
      </div>
      {editable && (
        <div className="flex gap-2">
          <button
            type="button"
            onClick={() => start.mutate()}
            disabled={start.isPending}
            data-testid="connector-oauth-connect"
            className={`${btn} text-blue-600 dark:text-blue-400 hover:bg-blue-50 dark:hover:bg-blue-950/40`}
          >
            {status.state === 'not_connected'
              ? t('connectorOAuth.connect')
              : t('connectorOAuth.reconnect')}
          </button>
          {status.state !== 'not_connected' && (
            <button
              type="button"
              onClick={() => void fragTrennen()}
              disabled={trennen.isPending}
              data-testid="connector-oauth-disconnect"
              className={`${btn} text-red-500 dark:text-red-400 hover:bg-red-50 dark:hover:bg-red-950/40`}
            >
              {t('connectorOAuth.disconnect')}
            </button>
          )}
        </div>
      )}
      {meldung && (
        <p
          className={
            meldung.ok ? 'text-green-600 dark:text-green-400' : 'text-red-500 dark:text-red-400'
          }
        >
          {meldung.text}
        </p>
      )}
    </div>
  );
}
