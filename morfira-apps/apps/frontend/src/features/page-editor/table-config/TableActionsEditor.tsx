import { useState } from 'react';
import { useTranslation } from 'react-i18next';
import ActionFields, { type ActionConfig } from './action-fields.js';
import { patchDraft } from './patch-draft.js';

/**
 * Structured editor for `options.rowActions` / `options.headerActions` (T2). Replaces
 * the raw JSON field: each action is a card with label, icon picker, type-specific
 * inputs (URL / action picker / event), params, confirm and variant. Header actions
 * additionally expose `bulk`.
 */
export default function TableActionsEditor({
  value,
  onChange,
  isHeader,
}: {
  value: unknown;
  onChange: (val: unknown) => void;
  isHeader: boolean;
}) {
  const { t } = useTranslation();
  const [expanded, setExpanded] = useState<number | null>(null);
  const actions: ActionConfig[] = Array.isArray(value) ? (value as ActionConfig[]) : [];

  const update = (next: ActionConfig[]) => onChange(next.length === 0 ? undefined : next);

  const patchAction = (
    index: number,
    patch: Partial<ActionConfig>,
    remove: (keyof ActionConfig)[] = []
  ) => {
    update(actions.map((a, i) => (i === index ? patchDraft(a, patch, remove) : a)));
  };

  const move = (index: number, dir: -1 | 1) => {
    const target = index + dir;
    if (target < 0 || target >= actions.length) return;
    const next = [...actions];
    const [a] = next.splice(index, 1);
    next.splice(target, 0, a!);
    update(next);
    setExpanded(null);
  };

  const add = () => {
    update([...actions, { type: 'run_action' }]);
    setExpanded(actions.length);
  };

  return (
    <div className="space-y-1.5">
      {actions.map((action, i) => (
        <div
          key={i}
          className="rounded border border-gray-200 dark:border-gray-700 bg-white dark:bg-gray-800"
        >
          <div className="flex items-center gap-1 px-2 py-1">
            <button
              type="button"
              onClick={() => setExpanded(expanded === i ? null : i)}
              className="flex-1 truncate text-left text-xs text-gray-700 dark:text-gray-200"
            >
              <span className="font-medium">
                {action.label || action.hint || t('tableActions.unnamed')}
              </span>
              <span className="text-gray-400 dark:text-gray-500">
                {' '}
                — {t(`tableActions.actionType.${action.type ?? 'run_action'}`)}
              </span>
            </button>
            {isHeader && action.placement && (
              <span className="text-[10px] text-gray-400 dark:text-gray-500">
                {t(`tableActions.placementShort.${action.placement}`)}
              </span>
            )}
            {action.variant === 'danger' && (
              <span className="text-[10px] text-red-500 dark:text-red-400">●</span>
            )}
            <button
              type="button"
              onClick={() => move(i, -1)}
              disabled={i === 0}
              className="px-1 text-gray-400 dark:text-gray-500 hover:text-gray-700 dark:hover:text-gray-200 disabled:opacity-30"
              aria-label={t('columnsEditor.moveUp')}
            >
              ↑
            </button>
            <button
              type="button"
              onClick={() => move(i, 1)}
              disabled={i === actions.length - 1}
              className="px-1 text-gray-400 dark:text-gray-500 hover:text-gray-700 dark:hover:text-gray-200 disabled:opacity-30"
              aria-label={t('columnsEditor.moveDown')}
            >
              ↓
            </button>
            <button
              type="button"
              onClick={() => update(actions.filter((_, j) => j !== i))}
              className="px-1 text-gray-400 dark:text-gray-500 hover:text-red-600 dark:hover:text-red-400"
              aria-label={t('common.delete')}
            >
              ✕
            </button>
          </div>

          {expanded === i && (
            <div className="border-t border-gray-100 dark:border-gray-700 px-2 py-2">
              <ActionFields
                action={action}
                onChange={(patch, remove) => patchAction(i, patch, remove)}
                allowedTypes={['run_action', 'navigate', 'emit_event', 'reload_data']}
                slot={isHeader ? 'header' : 'row'}
                showLabel
                showIcon
                showParams
                showConfirm
                showVariant
                showBulk={isHeader}
                showPlacement={isHeader}
                showConditions
              />
            </div>
          )}
        </div>
      ))}

      <button
        type="button"
        onClick={add}
        className="rounded border border-blue-200 dark:border-blue-900 px-2 py-1 text-xs text-blue-600 dark:text-blue-400 transition-colors hover:text-blue-700 dark:hover:text-blue-300"
      >
        {t('tableActions.add')}
      </button>
    </div>
  );
}
