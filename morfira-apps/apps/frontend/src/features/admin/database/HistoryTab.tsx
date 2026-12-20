import { useTranslation } from 'react-i18next';

import { historyLine } from './database-model.js';
import { useObjectHistory } from './use-database.js';
import { useFormatLocale } from '../../../lib/format-locale.js';

interface Props {
  appId: number;
  objectId: string;
  objectTypes: readonly string[];
}

/**
 * “Verlauf” (history) tab: what was changed on this object, by whom and through which entry point — from the
 * log that the DDL service has written itself since ADR 0229. Older entries only know the number
 * of fields; they are shown here too, the history of a table begins before ADR 0229.
 */
export default function HistoryTab({ appId, objectId, objectTypes }: Props) {
  const { t } = useTranslation();
  const { locale } = useFormatLocale();
  const { data: rows = [], isLoading } = useObjectHistory(appId, objectId, objectTypes);
  if (isLoading) return <p className="text-sm text-content-subtle">{t('common.loading')}</p>;
  if (rows.length === 0) {
    return <p className="text-sm text-content-faint">{t('database.historyEmpty')}</p>;
  }
  return (
    <ul className="space-y-2 text-sm" data-testid="database-history">
      {rows.map((row) => {
        const line = historyLine(row);
        return (
          <li key={line.id} className="rounded border border-edge px-3 py-2">
            <div className="flex flex-wrap items-baseline gap-2">
              <span className="font-medium text-content">
                {t(`database.historyAction.${line.action}`, { defaultValue: line.action })}
              </span>
              <span className="text-xs text-content-faint">
                {new Date(line.at).toLocaleString(locale)} · {line.username}
                {line.via ? ` · ${t(`database.via.${line.via}`, { defaultValue: line.via })}` : ''}
              </span>
            </div>
            {line.changes.length > 0 && (
              <p className="mt-1 font-mono text-xs text-content-muted">{line.changes.join(', ')}</p>
            )}
            <p className="mt-0.5 text-xs text-content-subtle">
              {[
                line.lostValues ? t('database.historyLost', { count: line.lostValues }) : null,
                line.deletedRecords !== undefined
                  ? t('database.historyDeleted', { count: line.deletedRecords })
                  : null,
                line.fieldCount !== undefined
                  ? t('database.historyFieldCount', { count: line.fieldCount })
                  : null,
                line.exportFormat
                  ? t('database.historyExport', {
                      count: line.exportRows ?? 0,
                      format: line.exportFormat.toUpperCase(),
                    })
                  : null,
                line.exportAborted ? t('database.historyExportAborted') : null,
              ]
                .filter(Boolean)
                .join(' · ')}
            </p>
          </li>
        );
      })}
    </ul>
  );
}
