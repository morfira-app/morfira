import { useMemo } from 'react';
import { useTranslation } from 'react-i18next';

import { cellText } from '../../elements/table/formatters.js';

interface Props {
  rows: Array<Record<string, unknown>>;
  /** Column order; without it, the keys of the rows in order of appearance. */
  columns?: string[];
  isLoading?: boolean;
  error?: string | null;
}

/**
 * A look at the data of an object — the first rows, plain and read-only. Shared by all
 * object kinds of the workspace; the caller fetches the rows (record store or console).
 */
export default function PreviewTable({ rows, columns, isLoading, error }: Props) {
  const { t } = useTranslation();
  const cols = useMemo(() => {
    const named = (columns ?? []).filter((n) => n.trim().length > 0);
    if (named.length > 0) return named;
    const seen: string[] = [];
    for (const row of rows) {
      for (const key of Object.keys(row)) if (!seen.includes(key)) seen.push(key);
    }
    return seen;
  }, [columns, rows]);

  if (isLoading) return <p className="text-sm text-content-subtle">{t('common.loading')}</p>;
  if (error) return <p className="text-sm text-red-600 dark:text-red-400">{error}</p>;
  if (rows.length === 0 || cols.length === 0) {
    return <p className="text-sm text-content-subtle">{t('records.previewEmpty')}</p>;
  }
  return (
    <div className="max-h-[60vh] overflow-auto rounded border border-edge">
      <table className="w-full border-collapse text-sm">
        <thead className="sticky top-0">
          <tr className="border-b border-edge bg-surface-sunken text-left text-xs uppercase text-content-subtle">
            {cols.map((name) => (
              <th key={name} className="px-2 py-1 font-mono">
                {name}
              </th>
            ))}
          </tr>
        </thead>
        <tbody>
          {rows.map((row, i) => (
            <tr key={i} className="border-b border-edge last:border-b-0">
              {cols.map((name) => (
                <td key={name} className="px-2 py-1 text-content-muted">
                  {row[name] === undefined ? (
                    <span className="text-content-faint">—</span>
                  ) : (
                    cellText(row[name])
                  )}
                </td>
              ))}
            </tr>
          ))}
        </tbody>
      </table>
    </div>
  );
}
