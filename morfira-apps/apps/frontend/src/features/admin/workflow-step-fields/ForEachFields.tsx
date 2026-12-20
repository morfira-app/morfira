import { useQuery } from '@tanstack/react-query';
import { useTranslation } from 'react-i18next';
import { api } from '../../../lib/api-client.js';
import {
  Field,
  inputCls,
  monoCls,
  type NamedOption,
  type WorkflowStepFieldsProps,
} from './shared.js';

/** Fields of the `for_each` workflow step (extracted from WorkflowStepFields.tsx). */
export default function ForEachFields({ step, apps, update }: WorkflowStepFieldsProps) {
  const { t } = useTranslation();
  const targetAppId = step.targetAppId ? Number(step.targetAppId) : null;
  const { data: actions } = useQuery({
    queryKey: ['admin-actions', targetAppId],
    queryFn: () => api.get<{ data: NamedOption[] }>(`/api/admin/apps/${targetAppId}/actions`),
    select: (r) => r.data,
    enabled: targetAppId !== null,
  });
  return (
    <>
      <div className="flex gap-2">
        <Field label={t('workflows.step.sourceKey')} className="flex-1">
          <input
            type="text"
            value={step.sourceKey}
            onChange={(e) => update({ sourceKey: e.target.value })}
            placeholder="rows"
            className={monoCls}
          />
        </Field>
        <Field label={t('workflows.step.itemVar')} className="w-32">
          <input
            type="text"
            value={step.itemVar}
            onChange={(e) => update({ itemVar: e.target.value })}
            placeholder="item"
            className={monoCls}
          />
        </Field>
      </div>
      <div className="flex gap-2">
        <Field label={t('workflows.step.targetApp')} className="flex-1">
          <select
            value={step.targetAppId}
            onChange={(e) => update({ targetAppId: e.target.value, actionId: '' })}
            className={inputCls}
          >
            <option value="">{t('workflows.step.selectApp')}</option>
            {apps.map((a) => (
              <option key={a.id} value={String(a.id)}>
                {a.name}
              </option>
            ))}
          </select>
        </Field>
        <Field label={t('workflows.step.action')} className="flex-1">
          <select
            value={step.actionId}
            onChange={(e) => update({ actionId: e.target.value })}
            disabled={targetAppId === null}
            className={`${inputCls} disabled:bg-gray-100 dark:disabled:bg-gray-700`}
          >
            <option value="">{t('workflows.step.selectAction')}</option>
            {actions?.map((a) => (
              <option key={a.id} value={String(a.id)}>
                {a.name}
              </option>
            ))}
          </select>
        </Field>
        <Field label={t('actions.step.resultKeyOptional')} className="w-40">
          <input
            type="text"
            value={step.resultKey}
            onChange={(e) => update({ resultKey: e.target.value })}
            className={monoCls}
          />
        </Field>
      </div>
      <div className="flex gap-2">
        <label className="flex items-end gap-2 pb-1.5 text-sm text-gray-600 dark:text-gray-300">
          <input
            type="checkbox"
            checked={step.onItemError === 'collect'}
            onChange={(e) => update({ onItemError: e.target.checked ? 'collect' : 'abort' })}
          />
          {t('actions.step.collectFailedRows')}
        </label>
        {step.onItemError === 'collect' && (
          <Field label={t('actions.step.failedRowsKey')} className="flex-1">
            <input
              type="text"
              value={step.errorKey}
              onChange={(e) => update({ errorKey: e.target.value })}
              placeholder="failed"
              className={monoCls}
            />
          </Field>
        )}
      </div>
      <p className="text-xs text-gray-400 dark:text-gray-500">
        {step.onItemError === 'collect' ? t('actions.step.collectFailedRowsHint') : null}
      </p>
    </>
  );
}
