import { useTranslation } from 'react-i18next';

import { asText, inputCls } from './shared.js';

/** Row editor of the `keyValue` block (label + value template per row). */
export default function KeyValueRowsEditor({
  rows,
  onChange,
}: {
  rows: { label: unknown; value: string }[];
  onChange: (rows: { label: string; value: string }[]) => void;
}) {
  const { t } = useTranslation();
  const normalized = rows.map((r) => ({ label: asText(r.label), value: r.value }));
  const set = (i: number, patch: Partial<{ label: string; value: string }>) =>
    onChange(normalized.map((r, j) => (i === j ? { ...r, ...patch } : r)));
  return (
    <div>
      <div className="mb-1 flex items-center justify-between">
        <label className="text-xs text-gray-500 dark:text-gray-400">
          {t('reports.field.rows')}
        </label>
        <button
          onClick={() => onChange([...normalized, { label: '', value: '' }])}
          className="text-xs font-medium text-blue-600 dark:text-blue-400 hover:text-blue-700 dark:hover:text-blue-300"
        >
          + {t('reports.field.addRow')}
        </button>
      </div>
      <div className="space-y-1">
        {normalized.map((r, i) => (
          <div key={i} className="flex items-center gap-1">
            <input
              type="text"
              value={r.label}
              onChange={(e) => set(i, { label: e.target.value })}
              placeholder={t('reports.field.rowLabel')}
              className={`${inputCls} flex-1`}
            />
            <input
              type="text"
              value={r.value}
              onChange={(e) => set(i, { value: e.target.value })}
              placeholder="${vars.…}"
              className={`${inputCls} flex-1 font-mono`}
            />
            <button
              onClick={() => onChange(normalized.filter((_, j) => j !== i))}
              className="h-7 w-7 shrink-0 rounded text-red-400 hover:bg-red-50 dark:hover:bg-red-950/40 hover:text-red-600 dark:hover:text-red-400"
              aria-label="remove row"
            >
              ×
            </button>
          </div>
        ))}
      </div>
    </div>
  );
}
