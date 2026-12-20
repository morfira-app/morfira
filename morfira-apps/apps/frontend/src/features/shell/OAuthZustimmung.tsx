import { useState } from 'react';
import { useQuery } from '@tanstack/react-query';
import { useTranslation } from 'react-i18next';

import { apiErrorLine } from '../../lib/api-error-text.js';
import { api } from '../../lib/api-client.js';
import { useFormatLocale } from '../../lib/format-locale.js';

interface AnfrageInfo {
  clientId: string;
  clientName: string | null;
  art: 'cimd' | 'dcr';
  redirectHost: string;
  localhost: boolean;
  hoechstensTage: number;
  /** Building from outside (ADR 0427): offered only to an instance admin. */
  bauenMoeglich?: boolean;
  /** Access was recently revoked from this client (B13) — allowing only with confirmation. */
  entzogenAm?: string | null;
}

/** The fields of the authorization request that the page passes on to the server unchanged. */
const FELDER = [
  'client_id',
  'redirect_uri',
  'response_type',
  'code_challenge',
  'code_challenge_method',
  'state',
  'resource',
] as const;

export function anfrageAusAdresse(search: string): Record<string, string> {
  const p = new URLSearchParams(search);
  const a: Record<string, string> = {};
  for (const k of FELDER) {
    const v = p.get(k);
    if (v !== null) a[k] = v;
  }
  return a;
}

const LAUFZEITEN = [7, 30, 90] as const;

/**
 * **Consent for a foreign agent** (ADR 0426, `/oauth/authorize`): a client (Claude, ChatGPT,
 * Claude Code …) asks for access in the name of the signed-in person. Consenting creates their
 * personal access (ADR 0423) — it may do what they may do, never more — and sends the browser back
 * to the client with a code. The page lives in the SPA because a page request carries no bearer
 * token; without a sign-in the router first leads to the login and then back here.
 */
export default function OAuthZustimmung() {
  const { t } = useTranslation();
  const { locale } = useFormatLocale();
  const anfrage = anfrageAusAdresse(typeof window === 'undefined' ? '' : window.location.search);
  const [tage, setTage] = useState<number>(30);
  const [bauen, setBauen] = useState(false);
  const [trotzEntzug, setTrotzEntzug] = useState(false);
  const [busy, setBusy] = useState(false);
  const [fehler, setFehler] = useState<string | null>(null);
  const { data, error, isLoading } = useQuery({
    queryKey: ['oauth-anfrage', anfrage],
    queryFn: () =>
      api.get<{ data: AnfrageInfo }>(
        `/api/oauth/anfrage?${new URLSearchParams(anfrage).toString()}`
      ),
    select: (r) => r.data,
    retry: false,
  });

  const entscheiden = async (erlaubt: boolean) => {
    setBusy(true);
    setFehler(null);
    try {
      const r = await api.post<{ data: { redirect: string } }>('/api/oauth/entscheidung', {
        ...anfrage,
        erlaubt,
        tage,
        ...(erlaubt && bauen ? { bauen: true } : {}),
        ...(erlaubt && trotzEntzug ? { trotzEntzug: true } : {}),
      });
      window.location.assign(r.data.redirect);
    } catch (e) {
      setFehler(apiErrorLine(e, t));
      setBusy(false);
    }
  };

  return (
    <div className="mx-auto max-w-lg space-y-4 p-6" data-testid="oauth-zustimmung">
      <h1 className="text-xl font-semibold text-content">{t('oauth.titel')}</h1>
      {isLoading && <p className="text-sm text-content-muted">{t('oauth.laedt')}</p>}
      {error && (
        <p
          role="alert"
          className="text-sm text-red-600 dark:text-red-400"
          data-testid="oauth-fehler"
        >
          {t('oauth.ungueltig')} {apiErrorLine(error, t)}
        </p>
      )}
      {data && (
        <>
          <p className="text-sm text-content">
            {t('oauth.frage', { name: data.clientName ?? data.redirectHost })}
          </p>
          <dl className="space-y-1 rounded-lg border border-edge p-3 text-sm">
            <div className="flex justify-between gap-3">
              <dt className="text-content-muted">{t('oauth.client')}</dt>
              <dd className="break-all text-right font-mono text-xs text-content">
                {data.clientId}
              </dd>
            </div>
            <div className="flex justify-between gap-3">
              <dt className="text-content-muted">{t('oauth.zurueck')}</dt>
              <dd className="font-mono text-xs text-content" data-testid="oauth-redirect">
                {data.redirectHost}
              </dd>
            </div>
          </dl>
          {data.localhost && (
            <p
              className="rounded bg-amber-50 px-3 py-2 text-sm text-amber-800 dark:bg-amber-950/40 dark:text-amber-200"
              data-testid="oauth-localhost"
            >
              {t('oauth.localhost', { host: data.redirectHost })}
            </p>
          )}
          {data.entzogenAm && (
            <div
              className="space-y-2 rounded bg-amber-50 px-3 py-2 text-sm text-amber-800 dark:bg-amber-950/40 dark:text-amber-200"
              data-testid="oauth-entzogen"
            >
              <p>
                {t('oauth.entzogen', {
                  name: data.clientName ?? data.redirectHost,
                  datum: new Date(data.entzogenAm).toLocaleString(locale),
                })}
              </p>
              <label className="flex items-start gap-2">
                <input
                  type="checkbox"
                  className="mt-0.5"
                  checked={trotzEntzug}
                  onChange={(e) => setTrotzEntzug(e.target.checked)}
                  data-testid="oauth-trotz-entzug"
                />
                <span>{t('oauth.trotzEntzug')}</span>
              </label>
            </div>
          )}
          <p className="text-sm text-content-muted">{t('oauth.grenze')}</p>
          <label className="flex items-center gap-2 text-sm text-content">
            {t('oauth.laufzeit')}
            <select
              value={tage}
              onChange={(e) => setTage(Number(e.target.value))}
              className="rounded border border-edge bg-surface px-2 py-1"
              data-testid="oauth-tage"
            >
              {LAUFZEITEN.filter((n) => n <= data.hoechstensTage).map((n) => (
                <option key={n} value={n}>
                  {t('oauth.tage', { count: n })}
                </option>
              ))}
            </select>
          </label>
          {data.bauenMoeglich && (
            <label className="flex items-start gap-2 text-sm text-content">
              <input
                type="checkbox"
                className="mt-0.5"
                checked={bauen}
                onChange={(e) => setBauen(e.target.checked)}
                data-testid="oauth-bauen"
              />
              <span>
                <span className="font-medium">{t('oauth.bauen')}</span>
                <span className="block text-content-muted">{t('oauth.bauenHint')}</span>
              </span>
            </label>
          )}
          <div className="flex gap-2">
            <button
              type="button"
              disabled={busy || (!!data.entzogenAm && !trotzEntzug)}
              onClick={() => void entscheiden(true)}
              className="rounded bg-[var(--app-accent,#2563eb)] px-3 py-2 text-sm font-medium text-[var(--accent-contrast,#fff)] disabled:opacity-50"
              data-testid="oauth-erlauben"
            >
              {t('oauth.erlauben')}
            </button>
            <button
              type="button"
              disabled={busy}
              onClick={() => void entscheiden(false)}
              className="rounded border border-edge px-3 py-2 text-sm font-medium text-content disabled:opacity-50"
              data-testid="oauth-ablehnen"
            >
              {t('oauth.ablehnen')}
            </button>
          </div>
          {fehler && (
            <p role="alert" className="text-sm text-red-600 dark:text-red-400">
              {fehler}
            </p>
          )}
        </>
      )}
    </div>
  );
}
