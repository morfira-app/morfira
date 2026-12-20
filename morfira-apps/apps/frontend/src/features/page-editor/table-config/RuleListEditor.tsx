import { useTranslation } from 'react-i18next';
import type {
  RowFormatOp,
  RowFormatRule,
  RowFormatStyle,
} from '../../elements/table/row-format.js';
import { INPUT_CLS } from './action-fields.js';
import { useTableColumns } from './use-table-config.js';

/**
 * Structured editor for a `RowFormatRule[]` — used both for `options.rowFormat`
 * (`table-row-format` field type, conditional row styling) and per-column `cellFormat`
 * (conditional cell styling). Each rule is `field op value → style`; the style is a safe
 * preset so no Tailwind knowledge is required. The former class field was dropped with ADR 0092
 * — it only worked by accident (spike V2). Stays JSON-First: emits the rule array, no element hardcode.
 *
 * With `showStyle={false}` the same design remains as a **pure condition editor**
 * (`field op value`, without style and without class escape hatch) — this is how the conditional
 * visibility/lock of a table action uses it. A second, almost identical component for this would be
 * exactly the duplication that would later let the grammar drift apart.
 */
const OPS: { op: RowFormatOp; key: string }[] = [
  { op: '==', key: 'eq' },
  { op: '!=', key: 'ne' },
  { op: '>', key: 'gt' },
  { op: '<', key: 'lt' },
  { op: '>=', key: 'gte' },
  { op: '<=', key: 'lte' },
  { op: 'contains', key: 'contains' },
  { op: 'empty', key: 'empty' },
  { op: 'not_empty', key: 'notEmpty' },
  { op: 'in', key: 'in' },
  { op: 'not_in', key: 'notIn' },
];

const STYLES: RowFormatStyle[] = [
  'red',
  'green',
  'yellow',
  'blue',
  'gray',
  'bold',
  'strike',
  'muted',
];

/** Operators that need no comparison value. */
const VALUELESS: ReadonlySet<RowFormatOp> = new Set<RowFormatOp>(['empty', 'not_empty']);

const colLabel = (c: { field: string; title?: string }) =>
  c.title && c.title !== c.field ? `${c.title} (${c.field})` : c.field;

export default function RuleListEditor({
  value,
  onChange,
  showStyle = true,
}: {
  value: unknown;
  onChange: (val: unknown) => void;
  /** Show style selection and class field (formatting) — off for pure conditions. */
  showStyle?: boolean;
}) {
  const { t } = useTranslation();
  const columns = useTableColumns();
  const rules: RowFormatRule[] = Array.isArray(value) ? (value as RowFormatRule[]) : [];

  const update = (next: RowFormatRule[]) => onChange(next.length === 0 ? undefined : next);
  const patch = (i: number, p: Partial<RowFormatRule>) =>
    update(rules.map((r, j) => (j === i ? { ...r, ...p } : r)));
  // Mutator form so clearing an optional field deletes the key (exactOptionalPropertyTypes).
  const patchField = (i: number, mutate: (rule: RowFormatRule) => void) =>
    update(
      rules.map((r, j) => {
        if (j !== i) return r;
        const next = { ...r };
        mutate(next);
        return next;
      })
    );

  const addRule = () =>
    update([
      ...rules,
      showStyle
        ? { field: columns[0]?.field ?? '', op: '==' as const, style: 'red' as const }
        : { field: columns[0]?.field ?? '', op: '==' as const },
    ]);

  return (
    <div className="space-y-1.5">
      {rules.map((rule, i) => (
        <div
          key={i}
          className="space-y-1 rounded border border-gray-200 dark:border-gray-700 p-1.5"
        >
          <div className="flex items-center gap-1">
            {columns.length > 0 ? (
              <select
                value={rule.field}
                onChange={(e) => patch(i, { field: e.target.value })}
                className={`${INPUT_CLS} flex-1 bg-white dark:bg-gray-800`}
              >
                <option value="">—</option>
                {columns.map((c) => (
                  <option key={c.field} value={c.field}>
                    {colLabel(c)}
                  </option>
                ))}
              </select>
            ) : (
              <input
                value={rule.field}
                onChange={(e) => patch(i, { field: e.target.value })}
                placeholder={t('ruleFormat.field')}
                className={`${INPUT_CLS} flex-1`}
              />
            )}
            <select
              value={rule.op}
              onChange={(e) => patch(i, { op: e.target.value as RowFormatOp })}
              className={`${INPUT_CLS} w-28 bg-white dark:bg-gray-800`}
            >
              {OPS.map(({ op, key }) => (
                <option key={op} value={op}>
                  {t(`ruleFormat.op.${key}`)}
                </option>
              ))}
            </select>
            <button
              type="button"
              onClick={() => update(rules.filter((_, j) => j !== i))}
              className="px-1 text-gray-400 dark:text-gray-500 hover:text-red-600 dark:hover:text-red-400"
              aria-label={t('common.delete')}
            >
              ✕
            </button>
          </div>
          <div className="grid grid-cols-2 gap-1">
            {!VALUELESS.has(rule.op) && (
              <input
                value={rule.value === undefined ? '' : String(rule.value)}
                onChange={(e) =>
                  patchField(i, (r) => {
                    if (e.target.value === '') delete r.value;
                    else r.value = e.target.value;
                  })
                }
                placeholder={t('ruleFormat.value')}
                className={INPUT_CLS}
              />
            )}
            {showStyle && (
              <select
                value={rule.style ?? ''}
                onChange={(e) =>
                  patchField(i, (r) => {
                    if (e.target.value === '') delete r.style;
                    else r.style = e.target.value as RowFormatStyle;
                  })
                }
                className={`${INPUT_CLS} bg-white dark:bg-gray-800`}
              >
                <option value="">—</option>
                {STYLES.map((s) => (
                  <option key={s} value={s}>
                    {t(`ruleFormat.style.${s}`)}
                  </option>
                ))}
              </select>
            )}
          </div>
        </div>
      ))}
      <button
        type="button"
        onClick={addRule}
        className="text-[11px] text-blue-600 dark:text-blue-400 hover:text-blue-700 dark:hover:text-blue-300"
      >
        {t('ruleFormat.addRule')}
      </button>
    </div>
  );
}
