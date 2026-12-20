import { useEffect, useState } from 'react';
import { useQuery, useQueryClient } from '@tanstack/react-query';

import { useTranslation } from 'react-i18next';
import { apiErrorLine } from '../../lib/api-error-text.js';
import { currentFormatLocale } from '../../lib/format-locale.js';

import { api, ApiClientError } from '../../lib/api-client.js';
import { EINRICHTEN_PFAD } from '../../lib/eigene-ca.js';
import { swBereit } from '../../lib/service-worker.js';
import { useAuthStore } from '../../stores/auth-store.js';

/**
 * **Push on this device — prototype for spike V6** (ADR 0576). Without polish: it serves the
 * check on the device (Android, iOS with own CA) and shows what leaves the house. Off from the
 * factory; the operator switches it on here.
 */

interface Geraet {
  id: number;
  geraet: string | null;
  dienst: string;
  angelegtAm: string;
  zuletztOkAm: string | null;
  letzterFehler: string | null;
}
interface Protokoll {
  geraet: string | null;
  dienst: string;
  status: number | null;
  fehler: string | null;
  dauerMs: number;
  bytes: number;
  kopf: Record<string, string>;
  vapid: { aud: string; exp: number; sub: string };
}
interface Stand {
  erlaubt: boolean;
  schluessel: string | null;
  geraete: Geraet[];
  protokoll: { am: string; geraete: Protokoll[] } | null;
}

export const PUSH_KEY = ['heute', 'push'] as const;
const KNOPF =
  'rounded border border-edge px-2 py-1 text-sm text-content hover:bg-surface-muted disabled:opacity-50';
const zeit = (iso: string | null) =>
  iso
    ? new Date(iso).toLocaleString(currentFormatLocale(), {
        dateStyle: 'short',
        timeStyle: 'medium',
      })
    : '—';

/** What the browser can do — without service worker, PushManager and Notification no push. */
function unterstuetzung(): { geht: boolean; grund: 'https' | 'ios' | 'browser' | null } {
  if (typeof window === 'undefined') return { geht: false, grund: 'browser' };
  if (!window.isSecureContext) return { geht: false, grund: 'https' };
  const ios = /iPhone|iPad/.test(navigator.userAgent);
  const installiert =
    window.matchMedia?.('(display-mode: standalone)').matches ||
    (navigator as Navigator & { standalone?: boolean }).standalone === true;
  if (
    !('serviceWorker' in navigator) ||
    !('PushManager' in window) ||
    !('Notification' in window)
  ) {
    return { geht: false, grund: ios && !installiert ? 'ios' : 'browser' };
  }
  return { geht: true, grund: null };
}

const alsSchluessel = (b64url: string): Uint8Array => {
  const b64 = b64url.replace(/-/g, '+').replace(/_/g, '/');
  const roh = atob(b64 + '='.repeat((4 - (b64.length % 4)) % 4));
  return Uint8Array.from(roh, (c) => c.charCodeAt(0));
};

export default function PushGeraet() {
  const { t } = useTranslation();
  const qc = useQueryClient();
  const isAdmin = useAuthStore((s) => s.user?.isAdmin ?? false);
  const { data: stand } = useQuery({
    queryKey: PUSH_KEY,
    // Only take over what has the shape — a foreign or older response does not break the page.
    queryFn: async (): Promise<Stand> => {
      const d = (await api.get<{ data?: Partial<Stand> }>('/api/push/stand'))?.data ?? {};
      return {
        erlaubt: d.erlaubt === true,
        schluessel: typeof d.schluessel === 'string' ? d.schluessel : null,
        geraete: Array.isArray(d.geraete) ? d.geraete : [],
        protokoll: d.protokoll ?? null,
      };
    },
    retry: false,
  });
  const [endpunkt, setEndpunkt] = useState<string | null>(null);
  const [erlaubnis, setErlaubnis] = useState<string>(
    typeof Notification === 'undefined' ? '—' : Notification.permission
  );
  const [laeuft, setLaeuft] = useState(false);
  const [meldung, setMeldung] = useState<string | null>(null);
  const [verzoegerung, setVerzoegerung] = useState(10);
  const [keinSw, setKeinSw] = useState(false);
  const geht = unterstuetzung();

  useEffect(() => {
    if (!geht.geht) return;
    void swBereit()
      .then((r) => r.pushManager.getSubscription())
      .then((s) => setEndpunkt(s?.endpoint ?? null))
      .catch(() => setEndpunkt(null));
  }, [geht.geht, stand?.geraete.length]);

  if (!stand) return null;
  if (!stand.erlaubt && !isAdmin) return null;

  const neu = () => void qc.invalidateQueries({ queryKey: PUSH_KEY });
  const tu = async (was: () => Promise<string | void>) => {
    setLaeuft(true);
    setMeldung(null);
    setKeinSw(false);
    try {
      const m = await was();
      if (m) setMeldung(m);
    } catch (err) {
      // Without a running service worker (often: certificate not installed, warning clicked away)
      // the button used to wait forever. Now it says so and leads to the setup (ADR 0585).
      if (err instanceof Error && err.message === 'KEIN_SERVICE_WORKER') {
        setKeinSw(true);
        setMeldung(t('heute.push.keinServiceWorker'));
        return;
      }
      setMeldung(
        err instanceof ApiClientError
          ? `${err.code}: ${apiErrorLine(err, t)}`
          : err instanceof Error
            ? `${err.name}: ${err.message}` // error-text: ok (browser push error, technical detail, not an API error)
            : String(err)
      );
    } finally {
      setLaeuft(false);
      neu();
    }
  };

  const einschalten = () =>
    tu(async () => {
      const p = await Notification.requestPermission();
      setErlaubnis(p);
      if (p !== 'granted') return t('heute.push.nichtErlaubt', { p });
      const reg = await swBereit();
      const abo =
        (await reg.pushManager.getSubscription()) ??
        (await reg.pushManager.subscribe({
          userVisibleOnly: true,
          applicationServerKey: alsSchluessel(stand.schluessel!) as BufferSource,
        }));
      const j = abo.toJSON() as { endpoint: string; keys: { p256dh: string; auth: string } };
      await api.post('/api/push/abo', { endpoint: j.endpoint, keys: j.keys });
      setEndpunkt(j.endpoint);
      return t('heute.push.angemeldetOk');
    });

  const ausschalten = () =>
    tu(async () => {
      const reg = await swBereit();
      const abo = await reg.pushManager.getSubscription();
      if (abo) {
        await api.post('/api/push/abmelden', { endpoint: abo.endpoint });
        await abo.unsubscribe();
      }
      setEndpunkt(null);
      return t('heute.push.abgemeldetOk');
    });

  const testen = () =>
    tu(async () => {
      await api.post('/api/push/test', { verzoegerung });
      return verzoegerung
        ? t('heute.push.testGleich', { s: verzoegerung })
        : t('heute.push.testRaus');
    });

  const schalte = (erlaubt: boolean) =>
    tu(async () => {
      await api.put('/api/push/einstellungen', { erlaubt });
    });

  const diesesGeraet = endpunkt !== null;
  return (
    <section className="space-y-3 border-t border-edge pt-6" data-testid="heute-push">
      <div>
        <h2 className="text-base font-semibold text-content">{t('heute.push.titel')}</h2>
        <p className="text-sm text-content-muted">{t('heute.push.intro')}</p>
      </div>

      {isAdmin && (
        <label className="flex items-center gap-2 text-sm text-content">
          <input
            type="checkbox"
            checked={stand.erlaubt}
            disabled={laeuft}
            onChange={(e) => void schalte(e.target.checked)}
            data-testid="push-erlaubt"
          />
          {t('heute.push.admin')}
        </label>
      )}

      {stand.erlaubt && (
        <>
          {!geht.geht ? (
            <p className="text-sm text-amber-700 dark:text-amber-300" data-testid="push-geht-nicht">
              {t(`heute.push.gehtNicht.${geht.grund ?? 'browser'}`)}
              {geht.grund === 'https' && (
                <>
                  {' '}
                  <a href={EINRICHTEN_PFAD} className="underline">
                    {t('heute.push.einrichten')}
                  </a>
                </>
              )}
            </p>
          ) : (
            <div className="flex flex-wrap items-center gap-2 text-sm text-content">
              <span data-testid="push-dieses-geraet">
                {diesesGeraet ? t('heute.push.angemeldet') : t('heute.push.nichtAngemeldet')}{' '}
                <span className="text-content-muted">
                  {t('heute.push.erlaubnis', { p: erlaubnis })}
                </span>
              </span>
              {diesesGeraet ? (
                <button
                  type="button"
                  className={KNOPF}
                  disabled={laeuft}
                  onClick={() => void ausschalten()}
                >
                  {t('heute.push.abmelden')}
                </button>
              ) : (
                <button
                  type="button"
                  className={KNOPF}
                  disabled={laeuft || erlaubnis === 'denied'}
                  onClick={() => void einschalten()}
                  data-testid="push-einschalten"
                >
                  {t('heute.push.einschalten')}
                </button>
              )}
            </div>
          )}

          {stand.geraete.length > 0 && (
            <div className="flex flex-wrap items-center gap-2 text-sm text-content">
              <select
                className="rounded border border-edge bg-surface px-2 py-1 text-sm"
                value={verzoegerung}
                onChange={(e) => setVerzoegerung(Number(e.target.value))}
                aria-label={t('heute.push.verzoegerung')}
              >
                <option value={0}>{t('heute.push.sofort')}</option>
                {[10, 30, 60].map((s) => (
                  <option key={s} value={s}>
                    {t('heute.push.inSek', { s })}
                  </option>
                ))}
              </select>
              <button
                type="button"
                className={KNOPF}
                disabled={laeuft}
                onClick={() => void testen()}
                data-testid="push-test"
              >
                {t('heute.push.testen')}
              </button>
              <button type="button" className={KNOPF} onClick={neu}>
                {t('heute.push.neuLaden')}
              </button>
            </div>
          )}

          {meldung && (
            <p role="status" className="text-sm text-content">
              {meldung}
              {keinSw && (
                <>
                  {' '}
                  <a href={EINRICHTEN_PFAD} className="underline" data-testid="push-einrichten">
                    {t('heute.push.einrichten')}
                  </a>
                </>
              )}
            </p>
          )}

          {stand.geraete.length > 0 && (
            <ul className="space-y-1 text-sm text-content" data-testid="push-geraete">
              {stand.geraete.map((g) => (
                <li key={g.id} className="flex flex-wrap items-center gap-2">
                  <span>
                    {t('heute.push.zeile', {
                      geraet: g.geraet ?? t('heute.push.geraet'),
                      dienst: g.dienst,
                      am: zeit(g.angelegtAm),
                      ok: zeit(g.zuletztOkAm),
                    })}
                    {g.letzterFehler && (
                      <span className="text-red-600 dark:text-red-400"> · {g.letzterFehler}</span>
                    )}
                  </span>
                  <button
                    type="button"
                    className="text-xs text-content-muted underline"
                    onClick={() =>
                      void tu(async () => void (await api.delete(`/api/push/abo/${g.id}`)))
                    }
                  >
                    {t('heute.push.entfernen')}
                  </button>
                </li>
              ))}
            </ul>
          )}

          {stand.protokoll && (
            <details className="text-xs text-content" data-testid="push-protokoll">
              <summary className="cursor-pointer text-content-muted">
                {t('heute.push.protokoll', { am: zeit(stand.protokoll.am) })}
              </summary>
              <div className="mt-1 space-y-2">
                {stand.protokoll.geraete.map((p, i) => (
                  <pre key={i} className="overflow-auto rounded bg-surface-muted p-2">
                    {JSON.stringify(p, null, 2)}
                  </pre>
                ))}
              </div>
            </details>
          )}
        </>
      )}
    </section>
  );
}
