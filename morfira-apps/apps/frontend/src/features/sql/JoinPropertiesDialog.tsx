import { useState } from 'react';
import { useTranslation } from 'react-i18next';
import type { SqlJoinType, SqlQueryModel } from '@morfira/zod-schemas';

import { parseQualified, setJoinConditions, setJoinType, tableRefKey } from './sql-canvas-model.js';

interface Props {
  model: SqlQueryModel;
  joinIndex: number;
  /** Columns per table ref (from the schema introspection) — for choosing the field pairs. */
  columnsOf: (ref: string) => string[];
  supportsFullJoin: boolean;
  onApply: (model: SqlQueryModel) => void;
  onClose: () => void;
}

interface Pair {
  other: string;
  join: string;
}

const selectCls =
  'px-2 py-1 text-xs border border-gray-200 dark:border-gray-700 rounded bg-white dark:bg-gray-800 text-gray-800 dark:text-gray-100 focus:outline-none focus:ring-1 focus:ring-blue-400';

/**
 * “Verknüpfungseigenschaften” (Join properties) as in Access (ADR
 * 0209): double-click on a join line opens the choice of the join type **in plain language** —
 * only matching rows, all from one table, all from the other, all from both (FULL, where the
 * dialect can) — and the field pairs. The left table is the one that stands earlier in the query,
 * the right one that of the JOIN.
 * Changes only `type` and `on` of this one JOIN; the draft then rewrites the text.
 */
export default function JoinPropertiesDialog({
  model,
  joinIndex,
  columnsOf,
  supportsFullJoin,
  onApply,
  onClose,
}: Props) {
  const { t } = useTranslation();
  const join = model.joins[joinIndex];
  const joinRef = join ? tableRefKey(join.table, join.alias) : '';
  // The other side: ref of the first condition that does not point to the JOIN table.
  const otherRef =
    join?.on
      .flatMap((c) => [parseQualified(c.left)?.ref, parseQualified(c.right)?.ref])
      .find((r): r is string => !!r && r !== joinRef) ??
    tableRefKey(model.from.table, model.from.alias);

  const [type, setType] = useState<SqlJoinType>(join?.type ?? 'inner');
  const [pairs, setPairs] = useState<Pair[]>(() =>
    (join?.on ?? []).map((c) => {
      const l = parseQualified(c.left);
      const r = parseQualified(c.right);
      // Each pair as (other side, JOIN table) — the same however the condition is written.
      if (l?.ref === joinRef) return { other: r?.col ?? '', join: l.col };
      return { other: l?.col ?? '', join: r?.col ?? '' };
    })
  );
  if (!join) return null;

  const otherCols = columnsOf(otherRef);
  const joinCols = columnsOf(joinRef);

  const apply = () => {
    let next = setJoinType(model, joinIndex, type);
    if (type !== 'cross') {
      next = setJoinConditions(
        next,
        joinIndex,
        pairs.map((p) => ({
          left: p.other ? `${otherRef}.${p.other}` : '',
          right: p.join ? `${joinRef}.${p.join}` : '',
        }))
      );
    }
    onApply(next);
  };

  const options: { value: SqlJoinType; label: string }[] = [
    { value: 'inner', label: t('sql.join.innerText') },
    { value: 'left', label: t('sql.join.leftText', { all: otherRef, matching: joinRef }) },
    { value: 'right', label: t('sql.join.leftText', { all: joinRef, matching: otherRef }) },
    ...(supportsFullJoin || type === 'full'
      ? [{ value: 'full' as const, label: t('sql.join.fullText', { a: otherRef, b: joinRef }) }]
      : []),
  ];

  return (
    <div
      className="fixed inset-0 z-[60] flex items-center justify-center bg-black/40 p-4"
      role="dialog"
      aria-modal="true"
      aria-label={t('sql.join.title')}
    >
      <div className="w-full max-w-lg rounded-xl bg-white dark:bg-gray-800 shadow-2xl">
        <div className="border-b border-gray-100 dark:border-gray-700 px-5 py-3">
          <h3 className="text-sm font-semibold text-gray-900 dark:text-gray-100">
            {t('sql.join.title')}
          </h3>
        </div>
        <div className="space-y-4 px-5 py-4 text-xs text-gray-700 dark:text-gray-200">
          <div className="space-y-1.5">
            <div className="grid grid-cols-[1fr_1fr_auto] gap-2 font-semibold text-gray-500 dark:text-gray-400">
              <span>
                {t('sql.join.leftTable')}: {otherRef}
              </span>
              <span>
                {t('sql.join.rightTable')}: {joinRef}
              </span>
              <span />
            </div>
            {pairs.map((p, i) => (
              <div key={i} className="grid grid-cols-[1fr_1fr_auto] items-center gap-2">
                <select
                  aria-label={t('sql.join.leftField')}
                  className={selectCls}
                  value={p.other}
                  onChange={(e) =>
                    setPairs(pairs.map((x, k) => (k === i ? { ...x, other: e.target.value } : x)))
                  }
                >
                  <option value="">—</option>
                  {[...new Set([...otherCols, p.other].filter(Boolean))].map((c) => (
                    <option key={c} value={c}>
                      {c}
                    </option>
                  ))}
                </select>
                <select
                  aria-label={t('sql.join.rightField')}
                  className={selectCls}
                  value={p.join}
                  onChange={(e) =>
                    setPairs(pairs.map((x, k) => (k === i ? { ...x, join: e.target.value } : x)))
                  }
                >
                  <option value="">—</option>
                  {[...new Set([...joinCols, p.join].filter(Boolean))].map((c) => (
                    <option key={c} value={c}>
                      {c}
                    </option>
                  ))}
                </select>
                <button
                  type="button"
                  aria-label={t('sql.join.removePair')}
                  onClick={() => setPairs(pairs.filter((_, k) => k !== i))}
                  className="px-1 text-gray-400 hover:text-red-600 dark:text-gray-500 dark:hover:text-red-400"
                >
                  ×
                </button>
              </div>
            ))}
            <button
              type="button"
              onClick={() => setPairs([...pairs, { other: '', join: '' }])}
              className="text-blue-600 hover:underline dark:text-blue-400"
            >
              + {t('sql.join.addPair')}
            </button>
          </div>

          <fieldset className="space-y-2">
            <legend className="mb-1 font-semibold text-gray-500 dark:text-gray-400">
              {t('sql.join.kind')}
            </legend>
            {options.map((o, i) => (
              <label key={o.value} className="flex cursor-pointer items-start gap-2">
                <input
                  type="radio"
                  name="join-type"
                  value={o.value}
                  checked={type === o.value}
                  onChange={() => setType(o.value)}
                  className="mt-0.5 accent-blue-600"
                />
                <span>
                  {i + 1}: {o.label}
                </span>
              </label>
            ))}
          </fieldset>
        </div>
        <div className="flex justify-end gap-3 border-t border-gray-100 dark:border-gray-700 px-5 py-3">
          <button
            type="button"
            onClick={onClose}
            className="rounded-lg px-4 py-2 text-sm text-gray-600 hover:bg-gray-100 dark:text-gray-300 dark:hover:bg-gray-700"
          >
            {t('common.cancel')}
          </button>
          <button
            type="button"
            onClick={apply}
            className="rounded-lg bg-blue-600 px-4 py-2 text-sm text-white hover:bg-blue-700"
          >
            {t('sql.apply')}
          </button>
        </div>
      </div>
    </div>
  );
}
