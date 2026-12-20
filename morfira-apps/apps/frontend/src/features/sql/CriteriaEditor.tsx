import { useTranslation } from 'react-i18next';
import {
  isCriterionGroup,
  isRawCriterion,
  type SqlCondition,
  type SqlCriterion,
  type SqlCriterionGroup,
  type SqlFilterOp,
} from '@morfira/zod-schemas';

const FILTER_OPS: SqlFilterOp[] = [
  '=',
  '!=',
  '<',
  '<=',
  '>',
  '>=',
  'like',
  'ilike',
  'not like',
  'in',
  'not in',
  'between',
  'is null',
  'is not null',
];

const inputCls =
  'px-2 py-1 text-xs border border-gray-200 dark:border-gray-700 rounded bg-white dark:bg-gray-800 focus:outline-none focus:ring-1 focus:ring-blue-400';
const linkCls =
  'px-2 py-0.5 text-xs text-blue-600 dark:text-blue-400 hover:bg-blue-50 dark:hover:bg-blue-950/40 rounded transition-colors';

interface Props {
  /** The criteria tree — `undefined` = no condition. */
  value: SqlCriterion | undefined;
  onChange: (next: SqlCriterion | undefined) => void;
  /** `datalist` id with column suggestions. */
  columnsListId: string;
  supportsIlike: boolean;
}

/** The top level is always a group in the editor — so AND/OR can be switched at any time. */
function asGroup(c: SqlCriterion | undefined): SqlCriterionGroup {
  if (!c) return { op: 'and', items: [] };
  return isCriterionGroup(c) && c.op !== 'not' ? c : { op: 'and', items: [c] };
}

/**
 * Edits `WHERE`/`HAVING` as a tree (model v2, ADR 0206): groups with AND/OR/NOT,
 * conditions `column op value` and free expressions. The QBE grid
 * replaces this list later; the tree underneath stays the same.
 */
export default function CriteriaEditor({ value, onChange, columnsListId, supportsIlike }: Props) {
  const root = asGroup(value);
  const emit = (next: SqlCriterionGroup) => onChange(next.items.length > 0 ? next : undefined);
  return (
    <GroupEditor
      group={root}
      onChange={emit}
      columnsListId={columnsListId}
      supportsIlike={supportsIlike}
      depth={0}
    />
  );
}

function GroupEditor({
  group,
  onChange,
  onRemove,
  columnsListId,
  supportsIlike,
  depth,
}: {
  group: SqlCriterionGroup;
  onChange: (next: SqlCriterionGroup) => void;
  onRemove?: () => void;
  columnsListId: string;
  supportsIlike: boolean;
  depth: number;
}) {
  const { t } = useTranslation();
  const setItem = (i: number, next: SqlCriterion | null) =>
    onChange({
      ...group,
      items:
        next === null
          ? group.items.filter((_, x) => x !== i)
          : group.items.map((c, x) => (x === i ? next : c)),
    });
  const add = (c: SqlCriterion) => onChange({ ...group, items: [...group.items, c] });

  return (
    <div
      className={`space-y-1.5 ${depth > 0 ? 'border-l-2 border-blue-200 dark:border-blue-900 pl-2' : ''}`}
    >
      <div className="flex items-center gap-2">
        <select
          aria-label={t('sql.criteria.combine')}
          className={inputCls}
          value={group.op}
          onChange={(e) => onChange({ ...group, op: e.target.value as SqlCriterionGroup['op'] })}
        >
          <option value="and">{t('sql.criteria.and')}</option>
          <option value="or">{t('sql.criteria.or')}</option>
          {depth > 0 && <option value="not">{t('sql.criteria.not')}</option>}
        </select>
        <button
          type="button"
          className={linkCls}
          onClick={() => add({ column: '', op: '=', value: '' })}
        >
          + {t('sql.criteria.condition')}
        </button>
        <button type="button" className={linkCls} onClick={() => add({ op: 'or', items: [] })}>
          + {t('sql.criteria.group')}
        </button>
        <button type="button" className={linkCls} onClick={() => add({ expr: '' })}>
          + {t('sql.criteria.expression')}
        </button>
        {onRemove && <RemoveBtn onClick={onRemove} />}
      </div>
      {group.items.map((c, i) => {
        if (isCriterionGroup(c)) {
          return (
            <GroupEditor
              key={i}
              group={c}
              onChange={(next) => setItem(i, next)}
              onRemove={() => setItem(i, null)}
              columnsListId={columnsListId}
              supportsIlike={supportsIlike}
              depth={depth + 1}
            />
          );
        }
        if (isRawCriterion(c)) {
          return (
            <div key={i} className="flex gap-2">
              <input
                className={`${inputCls} flex-1 font-mono`}
                placeholder={t('sql.criteria.expressionPlaceholder')}
                value={c.expr}
                onChange={(e) => setItem(i, { expr: e.target.value })}
              />
              <RemoveBtn onClick={() => setItem(i, null)} />
            </div>
          );
        }
        return (
          <ConditionRow
            key={i}
            cond={c}
            onChange={(next) => setItem(i, next)}
            onRemove={() => setItem(i, null)}
            columnsListId={columnsListId}
            supportsIlike={supportsIlike}
          />
        );
      })}
    </div>
  );
}

function ConditionRow({
  cond,
  onChange,
  onRemove,
  columnsListId,
  supportsIlike,
}: {
  cond: SqlCondition;
  onChange: (next: SqlCondition) => void;
  onRemove: () => void;
  columnsListId: string;
  supportsIlike: boolean;
}) {
  const { t } = useTranslation();
  const noValue = cond.op === 'is null' || cond.op === 'is not null';
  return (
    <div className="flex gap-2">
      <input
        list={columnsListId}
        className={`${inputCls} flex-1`}
        placeholder={t('sql.builder.column')}
        value={cond.column}
        onChange={(e) => onChange({ ...cond, column: e.target.value })}
      />
      <select
        className={inputCls}
        value={cond.op}
        onChange={(e) => onChange({ ...cond, op: e.target.value as SqlFilterOp })}
      >
        {FILTER_OPS.filter((op) => op !== 'ilike' || supportsIlike || cond.op === 'ilike').map(
          (op) => (
            <option key={op} value={op}>
              {op}
            </option>
          )
        )}
      </select>
      <input
        className={`${inputCls} flex-1 ${noValue ? 'invisible' : ''}`}
        placeholder={t('sql.builder.value')}
        value={cond.value ?? ''}
        disabled={noValue}
        onChange={(e) => onChange({ ...cond, value: e.target.value })}
      />
      {cond.op === 'between' && (
        <input
          className={`${inputCls} flex-1`}
          placeholder={t('sql.criteria.upperBound')}
          value={cond.value2 ?? ''}
          onChange={(e) => onChange({ ...cond, value2: e.target.value })}
        />
      )}
      <RemoveBtn onClick={onRemove} />
    </div>
  );
}

function RemoveBtn({ onClick }: { onClick: () => void }) {
  const { t } = useTranslation();
  return (
    <button
      type="button"
      onClick={onClick}
      className="px-2 text-gray-400 dark:text-gray-500 hover:text-red-600 dark:hover:text-red-400 transition-colors"
      aria-label={t('sql.criteria.remove')}
    >
      ×
    </button>
  );
}
