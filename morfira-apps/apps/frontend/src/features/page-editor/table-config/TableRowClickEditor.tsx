import { useTranslation } from 'react-i18next';
import ActionFields, { type ActionConfig } from './action-fields.js';
import { patchDraft } from './patch-draft.js';

/**
 * Editor for `options.onRowClick` (T2) — a single action triggered on row click.
 * Only navigate / emit_event make sense here (run_action would need confirm flows),
 * so the type list is restricted; an empty type clears the override.
 */
export default function TableRowClickEditor({
  value,
  onChange,
}: {
  value: unknown;
  onChange: (val: unknown) => void;
}) {
  const { t } = useTranslation();
  const action = (value && typeof value === 'object' ? value : {}) as ActionConfig;
  const enabled = !!action.type;

  const patch = (p: Partial<ActionConfig>, remove: (keyof ActionConfig)[] = []) =>
    onChange(patchDraft(action, p, remove));

  return (
    <div className="space-y-2">
      <label className="flex cursor-pointer items-center gap-1.5 text-xs text-gray-600 dark:text-gray-300">
        <input
          type="checkbox"
          checked={enabled}
          onChange={(e) => onChange(e.target.checked ? { type: 'navigate' } : undefined)}
          className="rounded border-gray-300 dark:border-gray-600 text-blue-600 dark:text-blue-400"
        />
        {t('tableActions.rowClickEnable')}
      </label>

      {enabled && (
        <div className="rounded border border-gray-200 dark:border-gray-700 bg-white dark:bg-gray-800 px-2 py-2">
          <ActionFields
            action={action}
            onChange={patch}
            allowedTypes={['navigate', 'emit_event']}
            slot="row"
            showParams
          />
        </div>
      )}
    </div>
  );
}
