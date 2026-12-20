import { useEffect, useMemo, useState, type KeyboardEvent } from 'react';
import { useTranslation } from 'react-i18next';
import type { SqlQueryKind, SqlQueryModel } from '@morfira/zod-schemas';

import CriteriaEditor from './CriteriaEditor.js';
import { parseQualified } from './sql-canvas-model.js';
import {
  QBE_FUNCS,
  fieldLabel,
  gridToModel,
  modelToGrid,
  parseFieldLabel,
  setTotals,
  type QbeColumn,
  type QbeFunc,
  type QbeGrid as Grid,
} from './qbe-grid.js';

interface Props {
  model: SqlQueryModel;
  onChange: (model: SqlQueryModel) => void;
  /** Table refs of the query (`alias || table`) — for the “Tabelle” (Table) row. */
  tableRefs: string[];
  /** `<datalist>` with qualified column names for the field cells. */
  columnsListId: string;
  supportsIlike: boolean;
  /** Columns of the target table of an append query — for the “Anfügen an” (Append to) row (ADR 0220). */
  targetColumns?: string[];
}

const cellCls =
  'w-full min-w-0 px-1.5 py-1 text-xs border border-gray-200 dark:border-gray-700 rounded bg-white dark:bg-gray-800 text-gray-800 dark:text-gray-100 focus:outline-none focus:ring-1 focus:ring-blue-400';
const labelCls =
  'sticky left-0 z-10 whitespace-nowrap bg-gray-50 dark:bg-gray-900 px-2 py-1 text-left text-[11px] font-semibold text-gray-500 dark:text-gray-400';

/** Change of a column — `undefined` removes the field (alias, sort, function). */
type ColumnPatch = { [K in keyof QbeColumn]?: QbeColumn[K] | undefined };

/**
 * A column takes effect if it is shown, sorted, filtered or grouped — in action queries
 * (ADR 0220), if it is updated, appended or filtered.
 */
function effective(c: QbeColumn, totals: boolean, kind: SqlQueryKind): boolean {
  if (!c.field.trim()) return false;
  const filters = c.criteria.some((x) => x.trim());
  if (kind === 'update') return !!c.update?.trim() || filters;
  if (kind === 'delete') return filters;
  if (kind === 'insert') {
    return !!c.appendTo?.trim() || !!c.sort || filters || (totals && c.func === 'group');
  }
  return c.show || !!c.sort || filters || (totals && c.func === 'group');
}

/**
 * Text field that commits only on leaving or with Enter — like the cells in Access. Otherwise
 * every keystroke would rewrite the model, and `> ` would become `= '>'` before the number is there.
 */
function CommitInput({
  value,
  onCommit,
  ...rest
}: {
  value: string;
  onCommit: (v: string) => void;
  placeholder?: string;
  title?: string;
  list?: string;
  'aria-label': string;
}) {
  const [draft, setDraft] = useState(value);
  const [editing, setEditing] = useState(false);
  useEffect(() => {
    if (!editing) setDraft(value);
  }, [value, editing]);
  const commit = () => {
    setEditing(false);
    if (draft !== value) onCommit(draft);
  };
  return (
    <input
      {...rest}
      className={cellCls}
      value={editing ? draft : value}
      onFocus={() => {
        setDraft(value);
        setEditing(true);
      }}
      onChange={(e) => setDraft(e.target.value)}
      onBlur={commit}
      onKeyDown={(e: KeyboardEvent<HTMLInputElement>) => {
        if (e.key === 'Enter') {
          e.preventDefault();
          commit();
        }
      }}
    />
  );
}

/**
 * The QBE grid of the query draft (ADR 0208): columns = fields,
 * rows field · table · function · sort · show · criteria · or. Projection of the model
 * via `modelToGrid`/`gridToModel`; columns without effect (just created, display off) it keeps
 * locally, until they cause something — the model knows only what SQL yields.
 */
export default function QbeGrid({
  model,
  onChange,
  tableRefs,
  columnsListId,
  supportsIlike,
  targetColumns = [],
}: Props) {
  const { t } = useTranslation();
  const kind: SqlQueryKind = model.kind ?? 'select';
  const isAction = kind !== 'select';
  const valuesRow = kind === 'insert' && model.into?.values === true;
  // Functions, No duplicates, Top values apply to every selection — also the one behind an
  // append query (`INSERT … SELECT … GROUP BY`); only `VALUES` and update/delete have none.
  const selectOptions = kind === 'select' || (kind === 'insert' && !valuesRow);
  const derived = useMemo(() => modelToGrid(model), [model]);
  const [pending, setPending] = useState<QbeColumn[]>([]);
  const [extraRows, setExtraRows] = useState(0);
  // “Funktionen an” (Functions on) without effect (no group/sum yet) is unknown to the model — kept
  // here.
  const [totalsLocal, setTotalsLocal] = useState(false);

  const totals = derived.totals || totalsLocal;
  const rows = Math.max(derived.rows, extraRows, 1);
  const pad = (c: QbeColumn): QbeColumn => ({
    ...c,
    criteria: Array.from({ length: rows }, (_, r) => c.criteria[r] ?? ''),
  });
  const grid: Grid = {
    ...derived,
    totals,
    rows,
    columns: [
      ...derived.columns,
      ...pending.filter(
        (p) => !derived.columns.some((c) => c.field === p.field && p.field.trim() !== '')
      ),
    ].map(pad),
  };

  const commit = (next: Grid) => {
    setPending(next.columns.filter((c) => !effective(c, next.totals, kind)));
    setExtraRows(next.rows);
    setTotalsLocal(next.totals);
    onChange(
      gridToModel(
        { ...next, columns: next.columns.filter((c) => effective(c, next.totals, kind)) },
        model
      )
    );
  };

  const updateColumn = (i: number, patch: ColumnPatch) =>
    commit({
      ...grid,
      columns: grid.columns.map((c, k) => {
        if (k !== i) return c;
        const next: QbeColumn = { ...c };
        for (const [key, v] of Object.entries(patch) as [keyof QbeColumn, unknown][]) {
          if (v === undefined) delete next[key];
          else (next as unknown as Record<string, unknown>)[key] = v;
        }
        return next;
      }),
    });

  const setCriteria = (i: number, r: number, text: string) =>
    updateColumn(i, {
      criteria: grid.columns[i]!.criteria.map((x, k) => (k === r ? text : x)),
    });

  const removeColumn = (i: number) =>
    commit({ ...grid, columns: grid.columns.filter((_, k) => k !== i) });

  const addColumn = () =>
    setPending([
      ...pending,
      {
        field: '',
        show: !isAction,
        ...(totals ? { func: 'group' as QbeFunc } : {}),
        criteria: Array.from({ length: rows }, () => ''),
      },
    ]);

  const tableOf = (field: string) => {
    const q = parseQualified(field);
    return q && tableRefs.includes(q.ref) ? q.ref : '';
  };
  const setTable = (i: number, ref: string) => {
    const c = grid.columns[i]!;
    const q = parseQualified(c.field);
    const col = q && tableRefs.includes(q.ref) ? q.col : c.field;
    updateColumn(i, { field: ref ? `${ref}.${col}` : col });
  };

  const funcLabel = (f: QbeFunc) => t(`sql.qbe.func.${f}`);

  return (
    <div className="space-y-2">
      {selectOptions && (
        <div className="flex flex-wrap items-center gap-x-4 gap-y-1.5 text-xs text-gray-600 dark:text-gray-300">
          <label className="flex items-center gap-1.5">
            <input
              type="checkbox"
              checked={totals}
              onChange={(e) => commit(setTotals(grid, e.target.checked))}
              className="h-3 w-3 accent-blue-600"
            />
            {t('sql.qbe.totals')}
          </label>
          <label className="flex items-center gap-1.5">
            <input
              type="checkbox"
              checked={model.distinct ?? false}
              onChange={(e) => {
                const next = { ...model };
                if (e.target.checked) next.distinct = true;
                else delete next.distinct;
                onChange(next);
              }}
              className="h-3 w-3 accent-blue-600"
            />
            {t('sql.qbe.distinct')}
          </label>
          <label className="flex items-center gap-1.5">
            {t('sql.qbe.top')}
            <input
              type="number"
              min={1}
              aria-label={t('sql.qbe.top')}
              value={model.limit ?? ''}
              onChange={(e) => {
                const next = { ...model };
                if (e.target.value) next.limit = Number(e.target.value);
                else delete next.limit;
                onChange(next);
              }}
              className={`${cellCls} !w-20`}
            />
          </label>
          <label className="flex items-center gap-1.5">
            {t('sql.qbe.offset')}
            <input
              type="number"
              min={0}
              aria-label={t('sql.qbe.offset')}
              value={model.offset ?? ''}
              onChange={(e) => {
                const next = { ...model };
                if (e.target.value) next.offset = Number(e.target.value);
                else delete next.offset;
                onChange(next);
              }}
              className={`${cellCls} !w-20`}
            />
          </label>
        </div>
      )}

      <div className="overflow-x-auto rounded border border-gray-200 dark:border-gray-700">
        <table className="border-collapse text-xs" data-qbe-grid>
          <tbody>
            <tr>
              <th className={labelCls}>{t('sql.qbe.field')}</th>
              {grid.columns.map((c, i) => (
                <td key={i} className="min-w-[9rem] p-1 align-top">
                  <div className="flex items-center gap-1">
                    <CommitInput
                      aria-label={`${t('sql.qbe.field')} ${i + 1}`}
                      list={columnsListId}
                      placeholder={t('sql.qbe.fieldPlaceholder')}
                      value={fieldLabel(c)}
                      onCommit={(v) => {
                        const parsed = parseFieldLabel(v);
                        updateColumn(i, { field: parsed.field, alias: parsed.alias });
                      }}
                    />
                    <button
                      type="button"
                      aria-label={t('sql.qbe.removeColumn')}
                      title={t('sql.qbe.removeColumn')}
                      onClick={() => removeColumn(i)}
                      className="px-1 text-gray-400 hover:text-red-600 dark:text-gray-500 dark:hover:text-red-400"
                    >
                      ×
                    </button>
                  </div>
                </td>
              ))}
              <td className="p-1 align-top">
                <button
                  type="button"
                  onClick={addColumn}
                  className="whitespace-nowrap px-2 py-1 text-blue-600 hover:underline dark:text-blue-400"
                >
                  + {t('sql.qbe.addColumn')}
                </button>
              </td>
            </tr>
            {!valuesRow && (
              <tr>
                <th className={labelCls}>{t('sql.qbe.table')}</th>
                {grid.columns.map((c, i) => (
                  <td key={i} className="p-1">
                    <select
                      aria-label={`${t('sql.qbe.table')} ${i + 1}`}
                      value={tableOf(c.field)}
                      onChange={(e) => setTable(i, e.target.value)}
                      className={cellCls}
                    >
                      <option value="">—</option>
                      {tableRefs.map((r) => (
                        <option key={r} value={r}>
                          {r}
                        </option>
                      ))}
                    </select>
                  </td>
                ))}
              </tr>
            )}
            {kind === 'update' && (
              <tr>
                <th className={labelCls}>{t('sql.qbe.updateTo')}</th>
                {grid.columns.map((c, i) => (
                  <td key={i} className="p-1">
                    <CommitInput
                      aria-label={`${t('sql.qbe.updateTo')} ${i + 1}`}
                      title={t('sql.qbe.updateToHint')}
                      value={c.update ?? ''}
                      onCommit={(v) => updateColumn(i, { update: v.trim() || undefined })}
                    />
                  </td>
                ))}
              </tr>
            )}
            {totals && (kind === 'select' || kind === 'insert') ? (
              <tr>
                <th className={labelCls}>{t('sql.qbe.funcRow')}</th>
                {grid.columns.map((c, i) => (
                  <td key={i} className="p-1">
                    <select
                      aria-label={`${t('sql.qbe.funcRow')} ${i + 1}`}
                      value={c.func ?? 'group'}
                      onChange={(e) => updateColumn(i, { func: e.target.value as QbeFunc })}
                      className={cellCls}
                    >
                      {QBE_FUNCS.map((f) => (
                        <option key={f} value={f}>
                          {funcLabel(f)}
                        </option>
                      ))}
                    </select>
                  </td>
                ))}
              </tr>
            ) : null}
            {selectOptions && (
              <tr>
                <th className={labelCls}>{t('sql.qbe.sort')}</th>
                {grid.columns.map((c, i) => (
                  <td key={i} className="p-1">
                    <select
                      aria-label={`${t('sql.qbe.sort')} ${i + 1}`}
                      value={c.sort ?? ''}
                      onChange={(e) =>
                        updateColumn(i, {
                          sort: (e.target.value || undefined) as QbeColumn['sort'],
                        })
                      }
                      className={cellCls}
                    >
                      <option value="">—</option>
                      <option value="asc">{t('sql.qbe.asc')}</option>
                      <option value="desc">{t('sql.qbe.desc')}</option>
                    </select>
                  </td>
                ))}
              </tr>
            )}
            {kind === 'insert' && (
              <tr>
                <th className={labelCls}>{t('sql.qbe.appendTo')}</th>
                {grid.columns.map((c, i) => (
                  <td key={i} className="p-1">
                    <select
                      aria-label={`${t('sql.qbe.appendTo')} ${i + 1}`}
                      value={c.appendTo ?? ''}
                      onChange={(e) => updateColumn(i, { appendTo: e.target.value || undefined })}
                      className={cellCls}
                    >
                      <option value="">—</option>
                      {[...new Set([...targetColumns, ...(c.appendTo ? [c.appendTo] : [])])].map(
                        (col) => (
                          <option key={col} value={col}>
                            {col}
                          </option>
                        )
                      )}
                    </select>
                  </td>
                ))}
              </tr>
            )}
            {kind === 'select' && (
              <tr>
                <th className={labelCls}>{t('sql.qbe.show')}</th>
                {grid.columns.map((c, i) => (
                  <td key={i} className="p-1 text-center">
                    <input
                      type="checkbox"
                      aria-label={`${t('sql.qbe.show')} ${i + 1}`}
                      checked={c.show}
                      onChange={(e) => updateColumn(i, { show: e.target.checked })}
                      className="h-3.5 w-3.5 accent-blue-600"
                    />
                  </td>
                ))}
              </tr>
            )}
            {!valuesRow &&
              Array.from({ length: rows }, (_, r) => (
                <tr key={`crit-${r}`}>
                  <th className={labelCls}>{r === 0 ? t('sql.qbe.criteria') : t('sql.qbe.or')}</th>
                  {grid.columns.map((c, i) => (
                    <td key={i} className="p-1">
                      <CommitInput
                        aria-label={`${r === 0 ? t('sql.qbe.criteria') : t('sql.qbe.or')} ${i + 1}`}
                        title={t('sql.qbe.criteriaHint')}
                        value={c.criteria[r] ?? ''}
                        onCommit={(v) => setCriteria(i, r, v)}
                      />
                    </td>
                  ))}
                </tr>
              ))}
            {!valuesRow && (
              <tr>
                <th className={labelCls} />
                <td colSpan={Math.max(1, grid.columns.length) + 1} className="p-1">
                  <button
                    type="button"
                    onClick={() => setExtraRows(rows + 1)}
                    className="text-blue-600 hover:underline dark:text-blue-400"
                  >
                    + {t('sql.qbe.addOrRow')}
                  </button>
                </td>
              </tr>
            )}
          </tbody>
        </table>
      </div>

      {grid.extraWhere && (
        <div className="space-y-1 rounded border border-amber-200 dark:border-amber-800 p-2">
          <p className="text-[11px] text-amber-800 dark:text-amber-200">
            {t('sql.qbe.extraWhere')}
          </p>
          <CriteriaEditor
            value={grid.extraWhere}
            onChange={(extraWhere) => {
              const next: Grid = { ...grid };
              if (extraWhere) next.extraWhere = extraWhere;
              else delete next.extraWhere;
              commit(next);
            }}
            columnsListId={columnsListId}
            supportsIlike={supportsIlike}
          />
        </div>
      )}
      {grid.extraHaving && (
        <div className="space-y-1 rounded border border-amber-200 dark:border-amber-800 p-2">
          <p className="text-[11px] text-amber-800 dark:text-amber-200">
            {t('sql.qbe.extraHaving')}
          </p>
          <CriteriaEditor
            value={grid.extraHaving}
            onChange={(extraHaving) => {
              const next: Grid = { ...grid };
              if (extraHaving) next.extraHaving = extraHaving;
              else delete next.extraHaving;
              commit(next);
            }}
            columnsListId={columnsListId}
            supportsIlike={supportsIlike}
          />
        </div>
      )}
    </div>
  );
}
