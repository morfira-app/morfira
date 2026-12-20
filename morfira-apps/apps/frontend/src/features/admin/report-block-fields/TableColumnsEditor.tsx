import { useTranslation } from 'react-i18next';
import type {
  ReportAlign,
  ReportCellFormat,
  ReportColumnSummary,
  ReportTableColumn,
} from '@morfira/zod-schemas';

import { ALIGNS, CELL_FORMATS, SUMMARIES, inputCls } from './shared.js';

/**
 * Column editor of the `table` block: field, heading, alignment, cell format and totals row.
 * An empty column list means “derive columns automatically from the data”.
 */
export default function TableColumnsEditor({
  columns,
  onChange,
}: {
  columns: ReportTableColumn[];
  onChange: (columns: ReportTableColumn[]) => void;
}) {
  const { t } = useTranslation();
  const set = (i: number, patch: Partial<ReportTableColumn>) =>
    onChange(columns.map((c, j) => (i === j ? { ...c, ...patch } : c)));
  return (
    <div>
      <div className="mb-1 flex items-center justify-between">
        <label className="text-xs text-gray-500 dark:text-gray-400">
          {t('reports.field.columns')}
        </label>
        <button
          onClick={() =>
            onChange([
              ...columns,
              { field: '', header: '', align: 'left', format: 'text', summary: 'none' },
            ])
          }
          className="text-xs font-medium text-blue-600 dark:text-blue-400 hover:text-blue-700 dark:hover:text-blue-300"
        >
          + {t('reports.field.addColumn')}
        </button>
      </div>
      {columns.length === 0 && (
        <p className="text-[11px] text-gray-400 dark:text-gray-500">
          {t('reports.field.columnsAuto')}
        </p>
      )}
      <div className="space-y-2">
        {columns.map((c, i) => (
          <div key={i} className="rounded border border-gray-200 dark:border-gray-700 p-1.5">
            <div className="flex items-center gap-1">
              <input
                type="text"
                value={c.field}
                onChange={(e) => set(i, { field: e.target.value })}
                placeholder={t('reports.field.colField')}
                className={`${inputCls} flex-1 font-mono`}
              />
              <input
                type="text"
                value={c.header}
                onChange={(e) => set(i, { header: e.target.value })}
                placeholder={t('reports.field.colHeader')}
                className={`${inputCls} flex-1`}
              />
              <button
                onClick={() => onChange(columns.filter((_, j) => j !== i))}
                className="h-7 w-7 shrink-0 rounded text-red-400 hover:bg-red-50 dark:hover:bg-red-950/40 hover:text-red-600 dark:hover:text-red-400"
                aria-label="remove column"
              >
                ×
              </button>
            </div>
            <div className="mt-1 flex items-center gap-1">
              <select
                value={c.align}
                onChange={(e) => set(i, { align: e.target.value as ReportAlign })}
                className={`${inputCls} flex-1`}
              >
                {ALIGNS.map((a) => (
                  <option key={a} value={a}>
                    {a}
                  </option>
                ))}
              </select>
              <select
                value={c.format}
                onChange={(e) => set(i, { format: e.target.value as ReportCellFormat })}
                className={`${inputCls} flex-1`}
                title={t('reports.field.format')}
              >
                {CELL_FORMATS.map((f) => (
                  <option key={f} value={f}>
                    {t(`reports.cellFormat.${f}`)}
                  </option>
                ))}
              </select>
              <select
                value={c.summary}
                onChange={(e) => set(i, { summary: e.target.value as ReportColumnSummary })}
                className={`${inputCls} flex-1`}
                title={t('reports.field.summary')}
              >
                {SUMMARIES.map((s) => (
                  <option key={s} value={s}>
                    {t(`reports.summary.${s}`)}
                  </option>
                ))}
              </select>
            </div>
          </div>
        ))}
      </div>
    </div>
  );
}
