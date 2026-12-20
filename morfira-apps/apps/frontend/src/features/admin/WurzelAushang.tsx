import { type ReactNode } from 'react';
import { useTranslation } from 'react-i18next';
import { useFormatLocale } from '../../lib/format-locale.js';

import { EINRICHTEN_PFAD, WURZEL_DATEI } from '../../lib/eigene-ca.js';
import { QrBild, inGruppen } from '../shared/QrBild.js';
import { useWurzel } from './wurzel-api.js';

export { inGruppen };

/**
 * **Notice “Diesem Server vertrauen”** (trust this server; ADR 0584). A print page
 * without an app shell: address, QR code to the certificate file, fingerprint and short instructions per
 * system.
 *
 * The notice is the **second way** to the reconciliation. A device fetches the file over a connection
 * it does not yet trust. A fingerprint on the same line could be forged together with the
 * file, one on paper could not. Hence only a **confirmed** root gets onto
 * the notice, that is, one that is remembered and unchanged and matches the server's chain.
 */
export default function WurzelAushang() {
  const { t } = useTranslation();
  const { locale } = useFormatLocale();
  const { data, isLoading, error } = useWurzel();

  const rahmen = (inhalt: ReactNode) => (
    <main className="mx-auto max-w-2xl bg-white p-8 text-black print:max-w-none print:p-0">
      {inhalt}
    </main>
  );

  if (isLoading) return rahmen(<p className="text-sm">{t('betriebsCheck.aushang.laden')}</p>);
  if (error || !data) return rahmen(<p className="text-sm">{t('betriebsCheck.aushang.fehler')}</p>);
  if (!data.interneCa) {
    return rahmen(<p className="text-sm">{t('betriebsCheck.aushang.keineInterneCa')}</p>);
  }
  if (!data.bestaetigt || !data.adresse || !data.fingerabdruck) {
    return rahmen(
      <p className="text-sm" data-testid="aushang-nicht-bestaetigt">
        {t('betriebsCheck.aushang.nichtBestaetigt')}
      </p>
    );
  }

  const adresse = data.adresse.replace(/\/+$/, '');
  // The QR code leads to the page “Dieses Gerät einrichten” (set up this device; ADR 0585): it recognizes the device,
  // offers the file and afterward shows whether it works.
  const url = `${adresse}${EINRICHTEN_PFAD}`;
  const datei = `${adresse}${WURZEL_DATEI}`;
  const datum = (iso: string) => new Date(iso).toLocaleDateString(locale);
  return rahmen(
    <article data-testid="wurzel-aushang" className="space-y-5">
      <div className="flex items-center justify-between gap-2 print:hidden">
        <a href="/admin-global/operations?tab=check" className="text-sm text-blue-700 underline">
          {t('betriebsCheck.aushang.zurueck')}
        </a>
        <button
          type="button"
          onClick={() => window.print()}
          className="rounded border border-gray-400 px-3 py-1 text-sm hover:bg-gray-100"
        >
          {t('betriebsCheck.aushang.drucken')}
        </button>
      </div>

      <header>
        <h1 className="text-2xl font-bold">{t('betriebsCheck.aushang.titel')}</h1>
        <p className="mt-2 text-sm leading-relaxed">
          {t('betriebsCheck.aushang.intro', { adresse })}
        </p>
      </header>

      <div className="flex flex-wrap items-start gap-6">
        <QrBild wert={url} testId="aushang-qr" />
        <ol className="min-w-0 flex-1 list-decimal space-y-2 pl-5 text-sm leading-relaxed">
          <li>{t('betriebsCheck.aushang.schritt1', { url, datei })}</li>
          <li>{t('betriebsCheck.aushang.schritt2')}</li>
          <li>
            {t('betriebsCheck.aushang.schritt3')}
            <ul className="mt-1 list-disc space-y-1 pl-4">
              {(['android', 'ios', 'windows', 'macos', 'andere'] as const).map((k) => (
                <li key={k}>{t(`betriebsCheck.aushang.${k}`)}</li>
              ))}
            </ul>
          </li>
          <li>{t('betriebsCheck.aushang.schritt4', { adresse })}</li>
        </ol>
      </div>

      <section className="rounded border-2 border-black p-4" data-testid="aushang-fingerabdruck">
        <p className="text-xs font-semibold uppercase tracking-wide">
          {t('betriebsCheck.aushang.sha256')}
        </p>
        <p className="mt-1 font-mono text-base leading-snug">
          {inGruppen(data.fingerabdruck).map((g) => (
            <span key={g} className="block">
              {g}
            </span>
          ))}
        </p>
        {data.fingerabdruckSha1 && (
          <>
            <p className="mt-3 text-xs font-semibold uppercase tracking-wide">
              {t('betriebsCheck.aushang.sha1')}
            </p>
            <p className="mt-1 font-mono text-sm">{data.fingerabdruckSha1}</p>
          </>
        )}
      </section>

      <p className="text-xs text-gray-600">
        {t('betriebsCheck.aushang.stand', {
          datum: datum(new Date().toISOString()),
          bis: data.gueltigBis ? datum(data.gueltigBis) : '—',
          name: data.name ?? '—',
        })}
      </p>
    </article>
  );
}
