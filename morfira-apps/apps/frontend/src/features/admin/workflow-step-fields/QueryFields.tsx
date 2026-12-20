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

/** Fields of the `query` workflow step (extracted from WorkflowStepFields.tsx). */
export default function QueryFields({ step, apps, update }: WorkflowStepFieldsProps) {
  const { t } = useTranslation();
  const targetAppId = step.targetAppId ? Number(step.targetAppId) : null;
  const { data: connectors } = useQuery({
    queryKey: ['admin-connectors', targetAppId],
    queryFn: () => api.get<{ data: NamedOption[] }>(`/api/admin/apps/${targetAppId}/connectors`),
    select: (r) => r.data,
    enabled: targetAppId !== null,
  });
  return (
    <>
      <div className="flex gap-2">
        <Field label={t('workflows.step.targetApp')} className="flex-1">
          <select
            value={step.targetAppId}
            onChange={(e) => update({ targetAppId: e.target.value, connectorId: '' })}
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
        <Field label={t('actions.step.connector')} className="flex-1">
          <select
            value={step.connectorId}
            onChange={(e) => update({ connectorId: e.target.value })}
            disabled={targetAppId === null}
            className={`${inputCls} disabled:bg-gray-100 dark:disabled:bg-gray-700`}
          >
            <option value="">{t('actions.step.connectorLocal')}</option>
            {connectors?.map((c) => (
              <option key={c.id} value={String(c.id)}>
                {c.name}
              </option>
            ))}
          </select>
        </Field>
        <Field label={t('actions.step.resultKey')} className="w-40">
          <input
            type="text"
            value={step.resultKey}
            onChange={(e) => update({ resultKey: e.target.value })}
            placeholder="rows"
            className={monoCls}
          />
        </Field>
      </div>
      <Field label={t('actions.step.query')}>
        <textarea
          value={step.query}
          onChange={(e) => update({ query: e.target.value })}
          rows={4}
          placeholder="SELECT * FROM ... WHERE x = ${vars.id}"
          className={`${monoCls} resize-y`}
          spellCheck={false}
        />
      </Field>
    </>
  );
}
