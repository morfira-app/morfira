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

/** Fields of the `invoke_action` workflow step (extracted from WorkflowStepFields.tsx). */
export default function InvokeActionFields({ step, apps, update }: WorkflowStepFieldsProps) {
  const { t } = useTranslation();
  const targetAppId = step.targetAppId ? Number(step.targetAppId) : null;
  const { data: actions } = useQuery({
    queryKey: ['admin-actions', targetAppId],
    queryFn: () => api.get<{ data: NamedOption[] }>(`/api/admin/apps/${targetAppId}/actions`),
    select: (r) => r.data,
    enabled: targetAppId !== null,
  });
  return (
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
  );
}
