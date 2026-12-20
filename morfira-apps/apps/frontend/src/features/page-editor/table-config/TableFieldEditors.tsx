import { useTranslation } from 'react-i18next';
import { INPUT_CLS, Labeled } from './action-fields.js';
import { useTableColumns } from './use-table-config.js';

const colLabel = (c: { field: string; title?: string }) =>
  c.title && c.title !== c.field ? `${c.title} (${c.field})` : c.field;

/**
 * Column picker for `options.groupBy` (single) and `options.detailFields` (multi).
 * Offers the element's configured columns as choices instead of free-text field names.
 */
export function TableFieldSelect({
  value,
  onChange,
  multiple,
}: {
  value: unknown;
  onChange: (val: unknown) => void;
  multiple: boolean;
}) {
  const { t } = useTranslation();
  const columns = useTableColumns();

  if (columns.length === 0) {
    return (
      <p className="text-[11px] text-gray-400 dark:text-gray-500">{t('tableFields.noColumns')}</p>
    );
  }

  if (!multiple) {
    const current = typeof value === 'string' ? value : '';
    return (
      <select
        value={current}
        onChange={(e) => onChange(e.target.value === '' ? undefined : e.target.value)}
        className={`${INPUT_CLS} bg-white dark:bg-gray-800`}
      >
        <option value="">{t('tableFields.none')}</option>
        {columns.map((c) => (
          <option key={c.field} value={c.field}>
            {colLabel(c)}
          </option>
        ))}
      </select>
    );
  }

  const selected: string[] = Array.isArray(value) ? (value as string[]) : [];
  const toggle = (field: string) => {
    const next = selected.includes(field)
      ? selected.filter((f) => f !== field)
      : [...selected, field];
    onChange(next.length === 0 ? undefined : next);
  };

  return (
    <div className="space-y-0.5">
      {columns.map((c) => (
        <label
          key={c.field}
          className="flex cursor-pointer items-center gap-2 rounded px-1 py-0.5 text-xs text-gray-700 dark:text-gray-200 hover:bg-gray-50 dark:hover:bg-gray-700"
        >
          <input
            type="checkbox"
            checked={selected.includes(c.field)}
            onChange={() => toggle(c.field)}
            className="rounded border-gray-300 dark:border-gray-600 text-blue-600 dark:text-blue-400"
          />
          {colLabel(c)}
        </label>
      ))}
    </div>
  );
}

interface SortLevel {
  column: string;
  dir?: 'asc' | 'desc';
}

/** Editor for `options.initialSort` — ordered list of column + direction. */
export function TableSortEditor({
  value,
  onChange,
}: {
  value: unknown;
  onChange: (val: unknown) => void;
}) {
  const { t } = useTranslation();
  const columns = useTableColumns();
  const levels: SortLevel[] = Array.isArray(value) ? (value as SortLevel[]) : [];

  const update = (next: SortLevel[]) => onChange(next.length === 0 ? undefined : next);
  const patch = (i: number, p: Partial<SortLevel>) =>
    update(levels.map((l, j) => (j === i ? { ...l, ...p } : l)));

  if (columns.length === 0) {
    return (
      <p className="text-[11px] text-gray-400 dark:text-gray-500">{t('tableFields.noColumns')}</p>
    );
  }

  return (
    <div className="space-y-1">
      {levels.map((level, i) => (
        <div key={i} className="flex items-center gap-1">
          <select
            value={level.column}
            onChange={(e) => patch(i, { column: e.target.value })}
            className={`${INPUT_CLS} flex-1 bg-white dark:bg-gray-800`}
          >
            <option value="">{t('tableFields.none')}</option>
            {columns.map((c) => (
              <option key={c.field} value={c.field}>
                {colLabel(c)}
              </option>
            ))}
          </select>
          <select
            value={level.dir ?? 'asc'}
            onChange={(e) => patch(i, { dir: e.target.value as 'asc' | 'desc' })}
            className={`${INPUT_CLS} w-20 bg-white dark:bg-gray-800`}
          >
            <option value="asc">{t('tableFields.asc')}</option>
            <option value="desc">{t('tableFields.desc')}</option>
          </select>
          <button
            type="button"
            onClick={() => update(levels.filter((_, j) => j !== i))}
            className="px-1 text-gray-400 dark:text-gray-500 hover:text-red-600 dark:hover:text-red-400"
            aria-label={t('common.delete')}
          >
            ✕
          </button>
        </div>
      ))}
      <button
        type="button"
        onClick={() => update([...levels, { column: columns[0]!.field, dir: 'asc' }])}
        className="text-[11px] text-blue-600 dark:text-blue-400 hover:text-blue-700 dark:hover:text-blue-300"
      >
        {t('tableFields.addSort')}
      </button>
    </div>
  );
}

/** Editor for `options.pendingParams` — a list of token paths (e.g. `params.SITE`). */
export function TableTokenListEditor({
  value,
  onChange,
}: {
  value: unknown;
  onChange: (val: unknown) => void;
}) {
  const { t } = useTranslation();
  const tokens: string[] = Array.isArray(value) ? (value as string[]) : [];

  const update = (next: string[]) =>
    onChange(next.filter((s) => s.trim() !== '').length === 0 ? undefined : next);

  return (
    <Labeled label={t('tableFields.pendingParams')}>
      <div className="space-y-1">
        {tokens.map((token, i) => (
          <div key={i} className="flex items-center gap-1">
            <input
              value={token}
              onChange={(e) => update(tokens.map((tk, j) => (j === i ? e.target.value : tk)))}
              placeholder="params.STANDORT"
              className={`${INPUT_CLS} flex-1`}
            />
            <button
              type="button"
              onClick={() => update(tokens.filter((_, j) => j !== i))}
              className="px-1 text-gray-400 dark:text-gray-500 hover:text-red-600 dark:hover:text-red-400"
              aria-label={t('common.delete')}
            >
              ✕
            </button>
          </div>
        ))}
        <button
          type="button"
          onClick={() => onChange([...tokens, ''])}
          className="text-[11px] text-blue-600 dark:text-blue-400 hover:text-blue-700 dark:hover:text-blue-300"
        >
          {t('tableFields.addToken')}
        </button>
      </div>
    </Labeled>
  );
}
