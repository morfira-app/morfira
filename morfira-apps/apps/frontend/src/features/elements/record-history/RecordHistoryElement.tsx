import { useQuery } from '@tanstack/react-query';
import { useTranslation } from 'react-i18next';
import { api } from '../../../lib/api-client.js';
import { useResolvedTemplate } from '../../page-context/use-element-value.js';
import type { ElementProps } from '../registry.js';
import { useFormatLocale } from '../../../lib/format-locale.js';

interface RecordHistoryConfig {
  collection?: string;
  /** Token for the record key (e.g. `${params.id}`); falls back to the data source's first row. */
  recordKey?: string;
  title?: string;
  maxEntries?: number;
  showData?: boolean;
}

interface HistoryEntry {
  id: number;
  action: 'create' | 'update' | 'delete';
  data: Record<string, unknown> | null;
  changedBy: string | null;
  changedAt: string;
  /** Who stands behind it and who executed it (ADR 0420/0424, B6) — missing for older entries. */
  verantwortlich?: string | null;
  ausfuehrend?: string | null;
  /** Written by an AI — an assistant's run or a foreign agent (ADR 0618). */
  ki?: boolean;
}

/** Executors that are an agent or an automation — then the row names on whose behalf. */
const NICHT_MENSCH = new Set(['bau-assistent', 'anwender-assistent', 'mcp', 'workflow', 'system']);

const ACTION_STYLE: Record<string, string> = {
  create: 'bg-green-100 text-green-700 dark:bg-green-950/40 dark:text-green-300',
  update: 'bg-blue-100 text-blue-700 dark:bg-blue-950/40 dark:text-blue-300',
  delete: 'bg-red-100 text-red-700 dark:bg-red-950/40 dark:text-red-300',
};

/**
 * record-history (A3): shows the change history (who/when/what) of a single record from the
 * App-Record-Store. The record key comes from a config token (`recordKey`) or, when bound to a
 * `record` data source, the first row's `record_key`. Read-only — backed by GET
 * /api/apps/:appId/records/:collection/:recordKey/history.
 */
export default function RecordHistoryElement({ element, initialData, appId }: ElementProps) {
  const cfg = element.config as unknown as RecordHistoryConfig;
  const { t } = useTranslation();
  const { locale } = useFormatLocale();
  const collection = cfg.collection ?? '';

  const tokenKey = useResolvedTemplate(cfg.recordKey ?? '');
  const firstRow = (Array.isArray(initialData) ? initialData[0] : null) as Record<
    string,
    unknown
  > | null;
  const recordKey =
    tokenKey ||
    (firstRow && typeof firstRow['record_key'] === 'string' ? firstRow['record_key'] : '');

  const { data: entries, isLoading } = useQuery({
    queryKey: ['record-history', appId, collection, recordKey],
    queryFn: () =>
      api.get<{ data: HistoryEntry[] }>(
        `/api/apps/${appId}/records/${encodeURIComponent(collection)}/${encodeURIComponent(recordKey)}/history`
      ),
    select: (r) => r.data,
    enabled: collection.length > 0 && recordKey.length > 0,
  });

  const max = cfg.maxEntries ?? 20;
  const shown = (entries ?? []).slice(0, max);

  return (
    <div className="flex flex-col gap-2 p-4 rounded-lg border border-gray-200 dark:border-gray-700 bg-white dark:bg-gray-800">
      {cfg.title && (
        <h3 className="text-sm font-semibold text-gray-800 dark:text-gray-100">{cfg.title}</h3>
      )}
      {!recordKey && (
        <p className="text-xs text-gray-400 dark:text-gray-500">{t('recordHistory.noRecord')}</p>
      )}
      {recordKey && isLoading && (
        <p className="text-xs text-gray-400 dark:text-gray-500">{t('recordHistory.loading')}</p>
      )}
      {recordKey && !isLoading && shown.length === 0 && (
        <p className="text-xs text-gray-400 dark:text-gray-500">{t('recordHistory.empty')}</p>
      )}
      <ol className="flex flex-col gap-2">
        {shown.map((e) => (
          <li
            key={e.id}
            className="flex flex-col gap-1 border-l-2 border-gray-200 dark:border-gray-700 pl-3 py-1"
          >
            <div className="flex items-center gap-2 text-xs">
              <span
                className={`px-1.5 py-0.5 rounded font-medium ${ACTION_STYLE[e.action] ?? 'bg-gray-100 text-gray-600 dark:bg-gray-700 dark:text-gray-300'}`}
              >
                {t(`recordHistory.action.${e.action}`)}
              </span>
              <span className="text-gray-500 dark:text-gray-400">
                {e.changedBy ?? t('recordHistory.system')}
              </span>
              {e.ausfuehrend && NICHT_MENSCH.has(e.ausfuehrend) && (
                <span
                  className="rounded bg-violet-100 px-1.5 py-0.5 text-violet-700 dark:bg-violet-950/40 dark:text-violet-300"
                  data-testid="history-agent"
                >
                  {t(`recordHistory.ausfuehrend.${e.ausfuehrend}`)}
                  {e.verantwortlich && e.verantwortlich !== e.changedBy
                    ? ` · ${t('recordHistory.imAuftrag', { name: e.verantwortlich })}`
                    : ''}
                </span>
              )}
              {e.ki && (
                <span
                  className="rounded bg-amber-100 px-1.5 py-0.5 font-medium text-amber-800 dark:bg-amber-950/40 dark:text-amber-300"
                  title={t('recordHistory.kiTitle')}
                  data-testid="history-ki"
                >
                  {t('common.kiBadge')}
                </span>
              )}
              <span className="text-gray-400 dark:text-gray-500">
                {new Date(e.changedAt).toLocaleString(locale)}
              </span>
            </div>
            {cfg.showData && e.data && (
              <pre className="text-[11px] leading-snug text-gray-600 dark:text-gray-300 bg-gray-50 dark:bg-gray-900 rounded p-2 overflow-x-auto">
                {JSON.stringify(e.data, null, 2)}
              </pre>
            )}
          </li>
        ))}
      </ol>
    </div>
  );
}
