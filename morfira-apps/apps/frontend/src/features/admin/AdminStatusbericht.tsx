import { useState } from 'react';
import { useQuery } from '@tanstack/react-query';
import { useTranslation } from 'react-i18next';
import type { Statusbericht } from '@morfira/zod-schemas';

import { api } from '../../lib/api-client.js';
import { copyToClipboard } from '../../lib/clipboard.js';
import AdminPageShell from './AdminPageShell.js';
import BetreuerVerwaltung from './BetreuerVerwaltung.js';
import SupportBundleDownload from './SupportBundleDownload.js';
import StatusberichtAnsicht from './StatusberichtAnsicht.js';

/** Loads the status report (admin-only, ADR 0513) — exactly what a caretaker would get. */
export function useStatusbericht() {
  return useQuery({
    queryKey: ['statusbericht'],
    queryFn: () => api.get<{ data: Statusbericht }>('/api/admin/operations/statusbericht'),
    select: (r) => r.data,
    staleTime: 60_000,
    retry: false,
  });
}

/**
 * “Was sieht mein Betreuer?” (what does my caretaker see?; ADR 0513) — the status report of the
 * instance, prepared readably **and** verbatim. It consists only of numbers, timestamps and
 * keys; the page also says what is never in it. Nothing is sent yet — the page shows
 * what a caretaker would get before there is one. It calls the same function as the later dispatch.
 */
export default function AdminStatusbericht() {
  const { t } = useTranslation();
  const { data, isLoading, error, refetch, isFetching } = useStatusbericht();
  const [kopiert, setKopiert] = useState<boolean | null>(null);

  const kopieren = async () => {
    if (!data) return;
    setKopiert(await copyToClipboard(JSON.stringify(data, null, 2)));
  };

  return (
    <AdminPageShell
      scope="instance"
      intro={t('statusbericht.intro')}
      width="wide"
      actions={
        <div className="flex gap-2">
          <button
            onClick={() => void kopieren()}
            disabled={!data}
            className="rounded border border-edge px-2.5 py-1 text-xs text-content-muted hover:bg-surface-muted disabled:opacity-50"
          >
            {kopiert === null
              ? t('statusbericht.kopieren')
              : kopiert
                ? t('statusbericht.kopiert')
                : t('statusbericht.nichtKopiert')}
          </button>
          <button
            onClick={() => void refetch()}
            disabled={isFetching}
            className="rounded border border-edge px-2.5 py-1 text-xs text-content-muted hover:bg-surface-muted disabled:opacity-50"
          >
            {t('statusbericht.neuErzeugen')}
          </button>
        </div>
      }
    >
      {isLoading ? (
        <p className="text-sm text-content-faint">{t('common.loading')}</p>
      ) : error || !data ? (
        <p className="text-sm text-red-600 dark:text-red-400">{t('statusbericht.loadError')}</p>
      ) : (
        <div className="space-y-6">
          <BetreuerVerwaltung />
          <SupportBundleDownload />
          <p
            data-testid="statusbericht-versand"
            className="rounded-lg border border-blue-200 bg-blue-50 p-3 text-xs text-blue-900 dark:border-blue-900/60 dark:bg-blue-950/30 dark:text-blue-200"
          >
            {t('statusbericht.nochKeinVersand')}
          </p>

          <StatusberichtAnsicht bericht={data} />

          <section className="rounded-lg border border-edge p-4">
            <h2 className="text-sm font-semibold text-content">{t('statusbericht.nie.titel')}</h2>
            <p className="mt-1 text-xs leading-relaxed text-content-subtle">
              {t('statusbericht.nie.text')}
            </p>
          </section>

          <details className="rounded-lg border border-edge p-3">
            <summary className="cursor-pointer text-sm font-semibold text-content-muted">
              {t('statusbericht.wortlaut')}
            </summary>
            <pre
              data-testid="statusbericht-wortlaut"
              className="mt-2 max-h-[32rem] overflow-auto rounded bg-surface-muted p-3 text-[11px] text-content"
            >
              {JSON.stringify(data, null, 2)}
            </pre>
          </details>
        </div>
      )}
    </AdminPageShell>
  );
}
