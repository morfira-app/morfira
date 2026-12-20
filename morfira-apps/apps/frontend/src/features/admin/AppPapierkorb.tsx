import { useState } from 'react';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { useParams } from '@tanstack/react-router';
import { useTranslation } from 'react-i18next';
import type { Application } from '@morfira/types';

import { api } from '../../lib/api-client.js';
import { apiErrorLine } from '../../lib/api-error-text.js';
import { useFormatLocale } from '../../lib/format-locale.js';
import AdminPageShell from './AdminPageShell.js';

interface Eintrag {
  id: number;
  collection: string;
  recordKey: string;
  geloeschtAm: string;
  geloeschtVon: string | null;
  daten: Record<string, unknown>;
}

/** The first few non-empty values of a record — enough to recognize it in the list. */
function kurzfassung(daten: Record<string, unknown>): string {
  return Object.values(daten)
    .filter((v) => v !== null && v !== '' && typeof v !== 'object')
    .slice(0, 3)
    .map((v) => String(v).slice(0, 40))
    .join(' · ');
}

/**
 * Recycle bin of an app (ADR 0612): deleted records of the last 30 days, restorable by the app's
 * managers. Instance admins find it as a tab of “Daten”, app managers as an entry of their own.
 */
export function AppPapierkorb() {
  const { t } = useTranslation();
  const { locale } = useFormatLocale();
  const qc = useQueryClient();
  const params = useParams({ strict: false }) as { appSlug?: string };
  const { data: apps } = useQuery({
    queryKey: ['apps'],
    queryFn: () => api.get<{ data: Application[] }>('/api/apps'),
    staleTime: 60_000,
    select: (r) => r.data,
  });
  const appId = apps?.find((a) => a.slug === params.appSlug)?.id;

  const {
    data: eintraege,
    error,
    isLoading,
  } = useQuery({
    queryKey: ['papierkorb', appId],
    queryFn: () => api.get<{ data: Eintrag[] }>(`/api/apps/${appId}/papierkorb`),
    select: (r) => r.data,
    enabled: appId !== undefined,
  });
  const [meldung, setMeldung] = useState<string | null>(null);
  const wiederherstellen = useMutation({
    mutationFn: (e: Eintrag) =>
      api.post(`/api/apps/${appId}/papierkorb/${e.id}/wiederherstellen`, {}),
    onSuccess: (_r, e) => {
      setMeldung(t('papierkorb.wiederhergestellt', { key: e.recordKey, table: e.collection }));
      void qc.invalidateQueries({ queryKey: ['papierkorb', appId] });
    },
    onError: (err) => setMeldung(apiErrorLine(err, t)),
  });

  return (
    <AdminPageShell scope="app" intro={t('papierkorb.intro')} width="wide">
      {meldung && (
        <p role="status" className="mb-3 text-sm text-content">
          {meldung}
        </p>
      )}
      {error && (
        <p role="alert" className="text-sm text-red-600 dark:text-red-400">
          {apiErrorLine(error, t)}
        </p>
      )}
      {isLoading && <p className="text-sm text-content-muted">{t('common.loading')}</p>}
      {eintraege && eintraege.length === 0 && (
        <p className="text-sm text-content-muted">{t('papierkorb.leer')}</p>
      )}
      {eintraege && eintraege.length > 0 && (
        <table className="w-full text-sm" data-testid="papierkorb-liste">
          <thead>
            <tr className="border-b border-edge text-left text-content-muted">
              <th className="py-2 pr-3 font-medium">{t('papierkorb.tabelle')}</th>
              <th className="py-2 pr-3 font-medium">{t('papierkorb.datensatz')}</th>
              <th className="py-2 pr-3 font-medium">{t('papierkorb.geloescht')}</th>
              <th className="py-2" />
            </tr>
          </thead>
          <tbody>
            {eintraege.map((e) => (
              <tr key={e.id} className="border-b border-edge">
                <td className="py-2 pr-3">{e.collection}</td>
                <td className="py-2 pr-3">
                  <span className="font-mono text-xs text-content-muted">{e.recordKey}</span>
                  {kurzfassung(e.daten) && <span className="ml-2">{kurzfassung(e.daten)}</span>}
                </td>
                <td className="py-2 pr-3 text-content-muted">
                  {new Date(e.geloeschtAm).toLocaleString(locale)}
                  {e.geloeschtVon ? ` · ${e.geloeschtVon}` : ''}
                </td>
                <td className="py-2 text-right">
                  <button
                    type="button"
                    disabled={wiederherstellen.isPending}
                    onClick={() => wiederherstellen.mutate(e)}
                    className="rounded border border-edge px-2 py-1 text-xs hover:bg-surface-muted disabled:opacity-50"
                  >
                    {t('papierkorb.wiederherstellen')}
                  </button>
                </td>
              </tr>
            ))}
          </tbody>
        </table>
      )}
    </AdminPageShell>
  );
}
