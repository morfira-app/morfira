import { useTranslation } from 'react-i18next';
import type { ColumnGroupDef } from '../../elements/table/column-groups.js';
import { INPUT_CLS, Labeled } from './action-fields.js';
import { patchDraft } from './patch-draft.js';
import { useTableColumns } from './use-table-config.js';

/**
 * Editor for `options.columnGroups` (ADR 0203): group columns under a heading
 * that can be expanded and collapsed in the running table.
 *
 * Per group: label, the columns (chosen from those created, not typed), which of them
 * **stay visible when collapsed** (without a choice the first) and whether it starts closed. If the
 * columns are not next to each other, the editor says so: the heading then splits into pieces.
 */
export default function TableColumnGroupsEditor({
  value,
  onChange,
}: {
  value: unknown;
  onChange: (val: unknown) => void;
}) {
  const { t } = useTranslation();
  const columns = useTableColumns();
  const groups: ColumnGroupDef[] = Array.isArray(value) ? (value as ColumnGroupDef[]) : [];

  const update = (next: ColumnGroupDef[]) => onChange(next.length === 0 ? undefined : next);
  const patch = (
    index: number,
    p: Partial<ColumnGroupDef>,
    remove: (keyof ColumnGroupDef)[] = []
  ) => update(groups.map((g, i) => (i === index ? patchDraft(g, p, remove) : g)));

  /** A column belongs to at most one group — a second heading above it would not work. */
  const ownerOf = (field: string): number => groups.findIndex((g) => g.columns?.includes(field));

  const toggleColumn = (index: number, field: string) => {
    const g = groups[index]!;
    const current = g.columns ?? [];
    const on = !current.includes(field);
    // Keep in column order — this way the group reads like the table.
    const nextCols = columns
      .map((c) => c.field)
      .filter((f) => (f === field ? on : current.includes(f)));
    const nextKeep = (g.keep ?? []).filter((f) => nextCols.includes(f));
    patch(
      index,
      {
        ...(nextCols.length > 0 ? { columns: nextCols } : {}),
        ...(nextKeep.length > 0 ? { keep: nextKeep } : {}),
      },
      [
        ...(nextCols.length > 0 ? [] : ['columns' as const]),
        ...(nextKeep.length > 0 ? [] : ['keep' as const]),
      ]
    );
  };

  const toggleKeep = (index: number, field: string) => {
    const keep = groups[index]!.keep ?? [];
    const next = keep.includes(field) ? keep.filter((f) => f !== field) : [...keep, field];
    patch(index, next.length > 0 ? { keep: next } : {}, next.length > 0 ? [] : ['keep']);
  };

  /** Are the columns of the group next to each other in the table? */
  const adjacent = (g: ColumnGroupDef): boolean => {
    const idx = (g.columns ?? [])
      .map((f) => columns.findIndex((c) => c.field === f))
      .filter((i) => i >= 0)
      .sort((a, b) => a - b);
    return idx.every((v, i) => i === 0 || v === idx[i - 1]! + 1);
  };

  if (columns.length === 0) {
    return <p className="text-[11px] text-content-faint">{t('tableFields.noColumns')}</p>;
  }

  return (
    <div className="space-y-1.5">
      {groups.map((g, i) => {
        const chosen = g.columns ?? [];
        const firstKept = (g.keep ?? []).length === 0 ? chosen[0] : undefined;
        return (
          <div
            key={i}
            data-column-group-editor={i}
            className="space-y-1.5 rounded border border-edge bg-surface px-2 py-2"
          >
            <div className="flex items-center gap-1">
              <input
                value={g.title ?? ''}
                onChange={(e) =>
                  e.target.value === ''
                    ? patch(i, {}, ['title'])
                    : patch(i, { title: e.target.value })
                }
                placeholder={t('columnGroups.titlePlaceholder')}
                aria-label={t('columnGroups.title')}
                className={`${INPUT_CLS} flex-1`}
              />
              <button
                type="button"
                onClick={() => update(groups.filter((_, j) => j !== i))}
                className="px-1 text-content-faint hover:text-red-600 dark:hover:text-red-400"
                aria-label={t('common.delete')}
              >
                ✕
              </button>
            </div>

            <Labeled label={t('columnGroups.columns')}>
              <div className="space-y-0.5">
                {columns.map((c) => {
                  const owner = ownerOf(c.field);
                  const elsewhere = owner >= 0 && owner !== i;
                  const inGroup = chosen.includes(c.field);
                  const kept = (g.keep ?? []).includes(c.field) || firstKept === c.field;
                  return (
                    <div key={c.field} className="flex items-center gap-1.5 text-xs">
                      <label
                        className={`flex flex-1 items-center gap-1.5 ${
                          elsewhere ? 'text-content-faint' : 'cursor-pointer text-content-muted'
                        }`}
                      >
                        <input
                          type="checkbox"
                          checked={inGroup}
                          disabled={elsewhere}
                          onChange={() => toggleColumn(i, c.field)}
                          className="rounded border-gray-300 dark:border-gray-600 text-blue-600 dark:text-blue-400"
                        />
                        <span className="truncate">{c.title || c.field}</span>
                        {elsewhere && (
                          <span className="text-[10px]">
                            {t('columnGroups.inOther', { title: groups[owner]?.title ?? '' })}
                          </span>
                        )}
                      </label>
                      {inGroup && (
                        <label
                          className="flex cursor-pointer items-center gap-1 text-[10px] text-content-subtle"
                          title={t('columnGroups.keepHint')}
                        >
                          <input
                            type="checkbox"
                            checked={kept}
                            onChange={() => toggleKeep(i, c.field)}
                            className="rounded border-gray-300 dark:border-gray-600 text-blue-600 dark:text-blue-400"
                          />
                          {t('columnGroups.keep')}
                        </label>
                      )}
                    </div>
                  );
                })}
              </div>
            </Labeled>

            <label className="flex cursor-pointer items-center gap-1.5 text-xs text-content-muted">
              <input
                type="checkbox"
                checked={g.collapsed === true}
                onChange={(e) =>
                  e.target.checked ? patch(i, { collapsed: true }) : patch(i, {}, ['collapsed'])
                }
                className="rounded border-gray-300 dark:border-gray-600 text-blue-600 dark:text-blue-400"
              />
              {t('columnGroups.startCollapsed')}
            </label>

            {chosen.length > 1 && !adjacent(g) && (
              <p className="rounded border border-amber-200 dark:border-amber-900/60 bg-amber-50 dark:bg-amber-950/30 px-1.5 py-1 text-[10px] leading-relaxed text-amber-800 dark:text-amber-300">
                {t('columnGroups.notAdjacent')}
              </p>
            )}
            {(g.title ?? '').trim() === '' && (
              <p className="text-[10px] text-content-faint">{t('columnGroups.needsTitle')}</p>
            )}
          </div>
        );
      })}

      <button
        type="button"
        onClick={() => update([...groups, { title: '' }])}
        className="rounded border border-blue-200 dark:border-blue-900 px-2 py-1 text-xs text-blue-600 dark:text-blue-400 transition-colors hover:text-blue-700 dark:hover:text-blue-300"
      >
        {t('columnGroups.add')}
      </button>
    </div>
  );
}
