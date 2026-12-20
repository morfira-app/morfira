import { useState } from 'react';
import { useTranslation } from 'react-i18next';
import type { SupportBundleStufe } from '@morfira/zod-schemas';

import { api } from '../../lib/api-client.js';
import { useConfirm } from '../shared/ConfirmProvider.js';

/** Save a fetched file in the browser — create an object URL, click, release it again. */
function speichere(blob: Blob, dateiname: string): void {
  const adresse = URL.createObjectURL(blob);
  const link = document.createElement('a');
  link.href = adresse;
  link.download = dateiname;
  document.body.appendChild(link);
  link.click();
  link.remove();
  URL.revokeObjectURL(adresse);
}

/**
 * Support bundle to download (ADR 0515) — for the customer themselves, even without a caretaker: they give
 * the file to whomever they want. The neutral level contains only numbers, keys and request IDs; the level
 * with logs can contain personal data and therefore asks first.
 */
export default function SupportBundleDownload() {
  const { t } = useTranslation();
  const confirm = useConfirm();
  const [laeuft, setLaeuft] = useState<SupportBundleStufe | null>(null);
  const [fehler, setFehler] = useState(false);

  const lade = async (stufe: SupportBundleStufe) => {
    if (
      stufe === 'protokolle' &&
      !(await confirm({
        title: t('supportBundle.protokolleTitel'),
        text: t('supportBundle.protokolleFrage'),
        confirmLabel: t('supportBundle.herunterladen'),
        tone: 'neutral',
        fokus: 'lesen',
      }))
    ) {
      return;
    }
    setLaeuft(stufe);
    setFehler(false);
    try {
      const blob = await api.getBlob(`/api/admin/support-bundle?stufe=${stufe}`);
      const tag = new Date().toISOString().slice(0, 10);
      speichere(blob, `morfira-support-${stufe}-${tag}.json`);
    } catch {
      setFehler(true);
    } finally {
      setLaeuft(null);
    }
  };

  const knopf =
    'rounded border border-edge px-2.5 py-1 text-xs text-content-muted hover:bg-surface-muted disabled:opacity-50';
  return (
    <section data-testid="support-bundle" className="space-y-2 rounded-lg border border-edge p-4">
      <h2 className="text-sm font-semibold text-content">{t('supportBundle.titel')}</h2>
      <p className="text-xs leading-relaxed text-content-subtle">{t('supportBundle.intro')}</p>
      <div className="flex flex-wrap gap-2">
        <button
          data-testid="support-bundle-neutral"
          disabled={laeuft !== null}
          onClick={() => void lade('neutral')}
          className={knopf}
        >
          {t('supportBundle.neutral')}
        </button>
        <button
          data-testid="support-bundle-protokolle"
          disabled={laeuft !== null}
          onClick={() => void lade('protokolle')}
          className={knopf}
        >
          {t('supportBundle.protokolle')}
        </button>
      </div>
      {fehler && (
        <p className="text-xs text-red-600 dark:text-red-400">{t('supportBundle.fehler')}</p>
      )}
    </section>
  );
}
