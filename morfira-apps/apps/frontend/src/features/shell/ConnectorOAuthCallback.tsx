import { useEffect, useRef, useState } from 'react';
import { useParams } from '@tanstack/react-router';
import { useTranslation } from 'react-i18next';
import type { ConnectorOAuthStatus } from '@morfira/zod-schemas';

import { api, ApiClientError } from '../../lib/api-client.js';
import {
  holeRueckweg,
  nimmRueckruf,
  rueckrufAusAdresse,
  verbindenFehlerSatz,
  type VerbindenFehler,
} from '../admin/connector-oauth.js';
import { apiErrorLine } from '../../lib/api-error-text.js';

type Ergebnis =
  | { art: 'ok'; status: ConnectorOAuthStatus & { previousRevoked?: string } }
  | { art: 'fehler'; text: string }
  | { art: 'nichts' };

/**
 * **Callback page of connecting** (`/oauth/connector-callback/<key>`, ADR 0442). The provider sends
 * the browser to the address **of** the connector being connected. The router took `code` and
 * `state` from the address before any redirect (`merkeRueckruf`); the page picks them up once and
 * sends them **signed in** to the server — only the admin who started can complete, and only via
 * the address of the right connector.
 */
export default function ConnectorOAuthCallback() {
  const { t } = useTranslation();
  const { schluessel } = useParams({ strict: false }) as { schluessel?: string };
  const gesendet = useRef(false);
  const [ergebnis, setErgebnis] = useState<Ergebnis | null>(null);
  const [rueckweg] = useState(() => holeRueckweg());

  useEffect(() => {
    if (gesendet.current) return;
    gesendet.current = true;
    const key = schluessel ?? '';
    // Remembered by the router; if the callback (without a router, in the test) is still in the
    // address, from there.
    const anfrage = nimmRueckruf(key) ?? rueckrufAusAdresse(window.location.search, key);
    if (window.location.search) window.history.replaceState(null, '', window.location.pathname);
    if (!anfrage) {
      // “Back” after connecting, a reload: there is nothing (more) to complete here — no error (K5).
      setErgebnis({ art: 'nichts' });
      return;
    }
    api
      .post<{ data: ConnectorOAuthStatus & { previousRevoked?: string } }>(
        '/api/admin/http-connectors/oauth/complete',
        anfrage
      )
      .then((r) => setErgebnis({ art: 'ok', status: r.data }))
      .catch((err: unknown) =>
        setErgebnis({
          art: 'fehler',
          text:
            err instanceof ApiClientError && err.code === 'CONNECTOR_OAUTH_FAILED'
              ? verbindenFehlerSatz((err.details ?? {}) as VerbindenFehler, t)
              : apiErrorLine(err, t),
        })
      );
  }, [t, schluessel]);

  const konto = (s: ConnectorOAuthStatus) =>
    // The same statement as in the list (K3): unchecked without TLS.
    s.account?.source === 'id_token' && s.account.label
      ? t(s.account.tls ? 'connectorOAuth.completedAs' : 'connectorOAuth.completedAsUnverified', {
          account: s.account.label,
        })
      : t('connectorOAuth.completed');

  return (
    <div className="min-h-screen bg-surface">
      <div className="mx-auto max-w-lg space-y-4 p-6" data-testid="connector-oauth-callback">
        <h1 className="text-xl font-semibold text-content">{t('connectorOAuth.callbackTitle')}</h1>
        {ergebnis === null && (
          <p className="text-sm text-content-muted">{t('connectorOAuth.completing')}</p>
        )}
        {ergebnis?.art === 'ok' && (
          <p
            className="text-sm text-green-700 dark:text-green-300"
            data-testid="connector-oauth-ok"
          >
            {konto(ergebnis.status)}
          </p>
        )}
        {ergebnis?.art === 'ok' && ergebnis.status.previousRevoked === 'failed' && (
          <p
            role="alert"
            className="text-sm text-amber-700 dark:text-amber-300"
            data-testid="connector-oauth-alt-nicht-widerrufen"
          >
            {t('connectorOAuth.previousNotRevoked')}
          </p>
        )}
        {ergebnis?.art === 'nichts' && (
          <p className="text-sm text-content-muted" data-testid="connector-oauth-nichts">
            {t('connectorOAuth.nothingToComplete')}
          </p>
        )}
        {ergebnis?.art === 'fehler' && (
          <p
            role="alert"
            className="break-words text-sm text-red-600 dark:text-red-400"
            data-testid="connector-oauth-fail"
          >
            {ergebnis.text}
          </p>
        )}
        {ergebnis !== null && (
          <a href={rueckweg} className="text-sm text-blue-600 dark:text-blue-400 hover:underline">
            {t('connectorOAuth.back')}
          </a>
        )}
      </div>
    </div>
  );
}
