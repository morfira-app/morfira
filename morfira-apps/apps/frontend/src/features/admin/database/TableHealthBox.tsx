import { useQuery } from '@tanstack/react-query';
import { useTranslation } from 'react-i18next';
import { useFormatLocale } from '../../../lib/format-locale.js';

import { api } from '../../../lib/api-client.js';
import { formatBytes } from '../records/read-file-content.js';

export interface TableHealth {
  collection: string;
  sizeBytes: number;
  rows: number;
  lastVacuum: string | null;
  lastAnalyze: string | null;
  seqScans: number;
  indexScans: number;
  indexes: Array<{
    name: string;
    columns: string[];
    sizeBytes: number;
    scans: number;
    primary: boolean;
    unique: boolean;
  }>;
}

/** The health of all tables of an app — one query, shared by all tables of the tree. */
export function useTableHealth(appId: number) {
  return useQuery({
    queryKey: ['database-health', appId],
    queryFn: () => api.get<{ data: TableHealth[] }>(`/api/admin/apps/${appId}/db/health`),
    select: (r) => r.data,
    staleTime: 30_000,
  });
}

/**
 * Health of a table (ADR 0239) in the “Struktur” (structure) tab: size, rows, last maintenance and which
 * indexes are used. An unused index costs on every write and never helps — the
 * row says so, instead of leaving it to the reader.
 */
export default function TableHealthBox({
  appId,
  collection,
}: {
  appId: number;
  collection: string;
}) {
  const { t } = useTranslation();
  const { locale } = useFormatLocale();
  const { data } = useTableHealth(appId);
  const h = data?.find((x) => x.collection === collection);
  if (!h) return null;
  const date = (v: string | null) =>
    v ? new Date(v).toLocaleString(locale) : t('database.health.never');
  return (
    <section
      className="mt-4 rounded border border-edge bg-surface-sunken p-3 text-sm"
      data-testid="database-table-health"
    >
      <h3 className="mb-2 text-xs font-semibold uppercase tracking-wide text-content-muted">
        {t('database.health.title')}
      </h3>
      <dl className="grid grid-cols-2 gap-x-4 gap-y-1 sm:grid-cols-4">
        <dt className="text-content-faint">{t('database.health.size')}</dt>
        <dd className="text-content">{formatBytes(h.sizeBytes)}</dd>
        <dt className="text-content-faint">{t('database.health.rows')}</dt>
        <dd className="text-content">{h.rows.toLocaleString(locale)}</dd>
        <dt className="text-content-faint">{t('database.health.vacuum')}</dt>
        <dd className="text-content">{date(h.lastVacuum)}</dd>
        <dt className="text-content-faint">{t('database.health.analyze')}</dt>
        <dd className="text-content">{date(h.lastAnalyze)}</dd>
      </dl>
      {h.indexes.length > 0 && (
        <table className="mt-3 w-full text-xs">
          <thead>
            <tr className="text-left text-content-faint">
              <th className="py-1 font-normal">{t('database.health.indexColumns')}</th>
              <th className="py-1 font-normal">{t('database.health.indexKind')}</th>
              <th className="py-1 text-right font-normal">{t('database.health.size')}</th>
              <th className="py-1 text-right font-normal">{t('database.health.scans')}</th>
            </tr>
          </thead>
          <tbody>
            {h.indexes.map((ix) => (
              <tr key={ix.name} className="border-t border-edge">
                <td className="py-1 font-mono text-content">{ix.columns.join(', ')}</td>
                <td className="py-1 text-content-muted">
                  {ix.primary
                    ? t('database.health.kindPrimary')
                    : ix.unique
                      ? t('database.health.kindUnique')
                      : t('database.health.kindIndex')}
                </td>
                <td className="py-1 text-right text-content-muted">{formatBytes(ix.sizeBytes)}</td>
                <td
                  className={`py-1 text-right ${
                    ix.scans === 0 && !ix.primary && !ix.unique
                      ? 'text-amber-700 dark:text-amber-400'
                      : 'text-content-muted'
                  }`}
                  title={
                    ix.scans === 0 && !ix.primary && !ix.unique
                      ? t('database.health.unusedHint')
                      : undefined
                  }
                >
                  {ix.scans.toLocaleString(locale)}
                </td>
              </tr>
            ))}
          </tbody>
        </table>
      )}
      <p className="mt-2 text-[11px] text-content-faint">{t('database.health.hint')}</p>
    </section>
  );
}
