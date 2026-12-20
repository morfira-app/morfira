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

/** Fields of the `invoke_workflow` workflow step (extracted from WorkflowStepFields.tsx). */
export default function InvokeWorkflowFields({ step, update }: WorkflowStepFieldsProps) {
  const { t } = useTranslation();
  const { data: workflows } = useQuery({
    queryKey: ['admin-workflows'],
    queryFn: () => api.get<{ data: NamedOption[] }>('/api/admin/workflows'),
    select: (r) => r.data,
  });
  return (
    <div className="flex gap-2">
      <Field label={t('workflows.step.targetWorkflow')} className="flex-1">
        <select
          value={step.workflowId}
          onChange={(e) => update({ workflowId: e.target.value })}
          className={inputCls}
        >
          <option value="">{t('workflows.step.selectWorkflow')}</option>
          {workflows?.map((w) => (
            <option key={w.id} value={String(w.id)}>
              {w.name}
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
