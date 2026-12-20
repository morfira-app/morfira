import { useTranslation } from 'react-i18next';
import { ActionPicker, INPUT_CLS, Labeled, type ActionTarget } from './action-fields.js';
import { useTableColumns } from './use-table-config.js';

/**
 * Editor for `options.rowReorder` (ADR 0074) — sort field plus write target.
 *
 * Two settings, because both are needed and do nothing alone: without a field nobody knows **where**
 * the position is stored; without a target it is saved nowhere. A handle that writes nothing
 * would promise an order that does not survive the next page load — which is why it appears at
 * runtime only once both are set.
 */
interface RowReorderConfig {
  field?: string;
  builtin?: string;
  actionId?: number;
}

export default function TableRowReorderEditor({
  value,
  onChange,
}: {
  value: unknown;
  onChange: (val: unknown) => void;
}) {
  const { t } = useTranslation();
  const columns = useTableColumns();
  const config = (value ?? {}) as RowReorderConfig;

  /** Remove an empty configuration entirely — a stub without settings would be a half-setting. */
  const update = (next: RowReorderConfig) => {
    const cleaned = Object.fromEntries(
      Object.entries(next).filter(([, v]) => v !== undefined && v !== '')
    );
    onChange(Object.keys(cleaned).length === 0 ? undefined : cleaned);
  };

  const setTarget = (next: ActionTarget) =>
    update({
      ...(config.field ? { field: config.field } : {}),
      ...(next.builtin
        ? { builtin: next.builtin }
        : next.actionId !== undefined
          ? { actionId: next.actionId }
          : {}),
    });

  return (
    <div className="space-y-2">
      <Labeled label={t('rowReorder.field')}>
        {columns.length > 0 ? (
          <select
            value={config.field ?? ''}
            onChange={(e) => update({ ...config, field: e.target.value })}
            className={`${INPUT_CLS} bg-white dark:bg-gray-800`}
          >
            <option value="">—</option>
            {columns.map((c) => (
              <option key={c.field} value={c.field}>
                {c.title && c.title !== c.field ? `${c.title} (${c.field})` : c.field}
              </option>
            ))}
          </select>
        ) : (
          <input
            value={config.field ?? ''}
            onChange={(e) => update({ ...config, field: e.target.value })}
            className={INPUT_CLS}
          />
        )}
      </Labeled>

      <Labeled label={t('rowReorder.target')}>
        <ActionPicker
          value={{
            ...(config.actionId !== undefined ? { actionId: config.actionId } : {}),
            ...(config.builtin ? { builtin: config.builtin } : {}),
          }}
          onChange={setTarget}
          slot="row-reorder"
        />
      </Labeled>

      <p className="text-[10px] text-gray-400 dark:text-gray-500">{t('rowReorder.hint')}</p>
    </div>
  );
}
