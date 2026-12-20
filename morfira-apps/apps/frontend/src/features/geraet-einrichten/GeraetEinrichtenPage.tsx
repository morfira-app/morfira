import { useEffect, useState, type ReactNode } from 'react';
import { useTranslation } from 'react-i18next';

import { EINRICHTEN_PFAD, WURZEL_DATEI, hatEigeneCa } from '../../lib/eigene-ca.js';
import { registriereServiceWorker, type SwZustand } from '../../lib/service-worker.js';
import { QrBild, inGruppen } from '../shared/QrBild.js';
import {
  SYSTEME,
  abdruecke,
  bewerteVertrauen,
  istFirefox,
  systemAus,
  type System,
  type Vertrauen,
} from './geraet.js';
import { vertrauensProbe, type ProbeErgebnis } from './probe.js';

const TON: Record<Vertrauen, string> = {
  vertraut:
    'border-emerald-200 bg-emerald-50 text-emerald-900 dark:border-emerald-900/60 dark:bg-emerald-950/30 dark:text-emerald-200',
  oeffentlich:
    'border-emerald-200 bg-emerald-50 text-emerald-900 dark:border-emerald-900/60 dark:bg-emerald-950/30 dark:text-emerald-200',
  firefoxUngewiss:
    'border-amber-200 bg-amber-50 text-amber-900 dark:border-amber-900/60 dark:bg-amber-950/30 dark:text-amber-200',
  nichtBestaetigt:
    'border-red-200 bg-red-50 text-red-900 dark:border-red-900/60 dark:bg-red-950/30 dark:text-red-200',
  nichtVertraut:
    'border-red-200 bg-red-50 text-red-900 dark:border-red-900/60 dark:bg-red-950/30 dark:text-red-200',
  ohneHttps:
    'border-amber-200 bg-amber-50 text-amber-900 dark:border-amber-900/60 dark:bg-amber-950/30 dark:text-amber-200',
  unbekannt:
    'border-amber-200 bg-amber-50 text-amber-900 dark:border-amber-900/60 dark:bg-amber-950/30 dark:text-amber-200',
};

const KNOPF =
  'inline-flex items-center rounded-lg border border-gray-300 px-3 py-1.5 text-sm font-medium text-gray-800 hover:bg-gray-100 dark:border-gray-600 dark:text-gray-100 dark:hover:bg-gray-700';

function Schritt({ n, titel, children }: { n: number; titel: string; children: ReactNode }) {
  return (
    <section className="space-y-2">
      <h2 className="text-base font-semibold text-gray-900 dark:text-gray-100">
        {n}. {titel}
      </h2>
      {children}
    </section>
  );
}

/**
 * **"Dieses Gerät einrichten" (Set up this device)** (ADR 0585).
 * Public, so without sign-in: it is needed precisely by a device that does not yet trust the
 * instance. It contains only public things (the root is a public certificate).
 *
 * - **Self-test** in the browser: a running service worker means "trusted", a `SecurityError`
 *   means "warning clicked away". Everything else is "unknown", never "fine". **Firefox** starts
 *   the service worker even after the warning was clicked away, so there it is no proof
 *   (addendum to ADR 0585). What holds is the **probe via the check port** (ADR 0587, `probe.ts`).
 *   Nothing is reported to the server: who set up which device is not recorded.
 * - **Instructions matching the device** (from the user agent), the other systems to choose from.
 * - **Fingerprint**, computed in the browser. It does not authenticate the file, which is why the
 *   comparison with the notice counts (ADR 0584).
 * - **QR code** of this page for a second device.
 */
export default function GeraetEinrichtenPage() {
  const { t } = useTranslation();
  const ua = typeof navigator === 'undefined' ? '' : navigator.userAgent;
  const erkannt = systemAus(ua, typeof navigator === 'undefined' ? 0 : navigator.maxTouchPoints);
  const firefox = istFirefox(ua);
  const [gewaehlt, setGewaehlt] = useState<System>(erkannt);
  const [eigeneCa, setEigeneCa] = useState<boolean | null | undefined>(undefined);
  const [sw, setSw] = useState<SwZustand | null>(null);
  const [probe, setProbe] = useState<{ ergebnis: ProbeErgebnis; port: number | null } | null>(
    null
  );
  const [abdruck, setAbdruck] = useState<{ sha256: string; sha1: string } | null | undefined>(
    undefined
  );

  useEffect(() => {
    let aktiv = true;
    void hatEigeneCa().then((v) => aktiv && setEigeneCa(v));
    void registriereServiceWorker().then((z) => aktiv && setSw(z));
    return () => {
      aktiv = false;
    };
  }, []);

  // The probe via the check port (ADR 0587), only with an own CA and over HTTPS.
  useEffect(() => {
    if (eigeneCa === undefined) return;
    if (eigeneCa !== true || !window.isSecureContext) {
      setProbe({ ergebnis: 'ohne', port: null });
      return;
    }
    let aktiv = true;
    void vertrauensProbe().then((p) => aktiv && setProbe(p));
    return () => {
      aktiv = false;
    };
  }, [eigeneCa]);

  useEffect(() => {
    if (eigeneCa !== true) return;
    let aktiv = true;
    fetch(WURZEL_DATEI, { cache: 'no-store' })
      .then((r) => r.text())
      .then(abdruecke)
      .then((a) => aktiv && setAbdruck(a))
      .catch(() => aktiv && setAbdruck(null));
    return () => {
      aktiv = false;
    };
  }, [eigeneCa]);

  const sicher = typeof window !== 'undefined' && window.isSecureContext;
  const vertrauen: Vertrauen | null =
    sw && eigeneCa !== undefined && probe
      ? bewerteVertrauen({ sichererKontext: sicher, eigeneCa, sw, firefox, probe: probe.ergebnis })
      : null;
  // The steps are needed by whoever does not (yet) safely trust an own CA.
  const mitSchritten =
    eigeneCa === true && vertrauen !== null && vertrauen !== 'vertraut' && sicher;
  const schritte = (s: System): string[] => {
    if (s === 'unbekannt') return [];
    const v: unknown = t(`geraetEinrichten.anleitung.${s}`, { returnObjects: true });
    return Array.isArray(v) ? v.filter((x): x is string => typeof x === 'string') : [];
  };
  const mobil = erkannt === 'android' || erkannt === 'ios';
  const hier = typeof window === 'undefined' ? '' : `${window.location.origin}${EINRICHTEN_PFAD}`;
  const httpsAdresse =
    typeof window === 'undefined'
      ? ''
      : `https://${window.location.host}${window.location.pathname}`;

  return (
    <div className="min-h-screen bg-gray-50 px-4 py-8 dark:bg-gray-900">
      <main
        className="mx-auto max-w-2xl space-y-6 rounded-xl border border-gray-200 bg-white p-6 text-gray-800 shadow-sm dark:border-gray-700 dark:bg-gray-800 dark:text-gray-200"
        data-testid="geraet-einrichten"
      >
        <header className="space-y-2">
          <h1 className="text-2xl font-bold text-gray-900 dark:text-gray-100">
            {t('geraetEinrichten.titel')}
          </h1>
          <p className="text-sm leading-relaxed">{t('geraetEinrichten.intro')}</p>
        </header>

        <div
          role="status"
          data-testid="einrichten-status"
          data-vertrauen={vertrauen ?? 'offen'}
          data-probe={probe?.ergebnis ?? 'offen'}
          className={`rounded-lg border p-4 text-sm ${vertrauen ? TON[vertrauen] : 'border-gray-200 dark:border-gray-700'}`}
        >
          {vertrauen
            ? t(`geraetEinrichten.status.${vertrauen}`, { port: probe?.port ?? '' })
            : t('geraetEinrichten.pruefe')}
          {vertrauen === 'ohneHttps' && (
            <a href={httpsAdresse} className="ml-1 underline">
              {t('geraetEinrichten.httpsOeffnen')}
            </a>
          )}
        </div>

        {mitSchritten && (
          <>
            <Schritt n={1} titel={t('geraetEinrichten.schrittLaden')}>
              <a href={WURZEL_DATEI} download className={KNOPF} data-testid="einrichten-laden">
                {t('geraetEinrichten.laden')}
              </a>
            </Schritt>

            <Schritt n={2} titel={t('geraetEinrichten.schrittVergleichen')}>
              {abdruck ? (
                <div
                  className="rounded border border-gray-300 p-3 font-mono text-sm dark:border-gray-600"
                  data-testid="einrichten-abdruck"
                >
                  <p className="text-xs font-semibold uppercase tracking-wide">SHA-256</p>
                  {inGruppen(abdruck.sha256).map((g) => (
                    <span key={g} className="block">
                      {g}
                    </span>
                  ))}
                  <p className="mt-2 text-xs font-semibold uppercase tracking-wide">SHA-1</p>
                  <span className="block break-all text-xs">{abdruck.sha1}</span>
                </div>
              ) : abdruck === null ? (
                <p className="text-sm">{t('geraetEinrichten.keinAbdruck')}</p>
              ) : null}
              <p className="text-sm leading-relaxed">{t('geraetEinrichten.vergleichen')}</p>
            </Schritt>

            <Schritt n={3} titel={t('geraetEinrichten.schrittInstallieren')}>
              <p className="text-xs text-gray-500 dark:text-gray-400">
                {t('geraetEinrichten.erkannt', {
                  system: t(`geraetEinrichten.system.${erkannt}`),
                })}
              </p>
              <div className="flex flex-wrap gap-1" role="group">
                {SYSTEME.map((s) => (
                  <button
                    key={s}
                    type="button"
                    aria-pressed={s === gewaehlt}
                    onClick={() => setGewaehlt(s)}
                    data-testid={`einrichten-system-${s}`}
                    className={[
                      'rounded-md border px-2 py-1 text-xs font-medium',
                      s === gewaehlt
                        ? 'border-blue-600 text-blue-700 dark:border-blue-400 dark:text-blue-300'
                        : 'border-gray-200 text-gray-600 dark:border-gray-600 dark:text-gray-300',
                    ].join(' ')}
                  >
                    {t(`geraetEinrichten.system.${s}`)}
                  </button>
                ))}
              </div>
              <ol
                className="list-decimal space-y-1 pl-5 text-sm leading-relaxed"
                data-testid="einrichten-anleitung"
                data-system={gewaehlt}
              >
                {schritte(gewaehlt).map((s) => (
                  <li key={s} className="break-words">
                    {s}
                  </li>
                ))}
              </ol>
              {firefox && gewaehlt === 'android' && (
                <p className="text-sm" data-testid="einrichten-firefox">
                  {t('geraetEinrichten.firefoxAndroid')}
                </p>
              )}
              {firefox && gewaehlt !== 'android' && gewaehlt !== 'ios' && (
                <p className="text-sm" data-testid="einrichten-firefox">
                  {t('geraetEinrichten.firefox')}
                </p>
              )}
              {gewaehlt === 'ios' && <p className="text-sm">{t('geraetEinrichten.iosPush')}</p>}
            </Schritt>

            <Schritt n={4} titel={t('geraetEinrichten.schrittPruefen')}>
              <p className="text-sm">{t('geraetEinrichten.pruefen')}</p>
              <button type="button" className={KNOPF} onClick={() => window.location.reload()}>
                {t('geraetEinrichten.neuLaden')}
              </button>
            </Schritt>
          </>
        )}

        {!mobil && hier && (
          <details className="text-sm">
            <summary className="cursor-pointer text-gray-600 dark:text-gray-300">
              {t('geraetEinrichten.anderesGeraet')}
            </summary>
            <div className="mt-2 flex items-center gap-4">
              <QrBild wert={hier} groesse={144} testId="einrichten-qr" />
              <p className="text-xs text-gray-500 dark:text-gray-400">
                {t('geraetEinrichten.anderesGeraetHinweis')}
              </p>
            </div>
          </details>
        )}

        <p className="text-sm">
          <a href="/" className="underline">
            {t('geraetEinrichten.zurueck')}
          </a>
        </p>
      </main>
    </div>
  );
}
