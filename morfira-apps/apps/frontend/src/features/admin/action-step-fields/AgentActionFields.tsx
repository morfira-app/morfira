import { useQuery } from '@tanstack/react-query';
import { useTranslation } from 'react-i18next';

import { api } from '../../../lib/api-client.js';
import { Field, Hint, inputCls, monoCls, type ActionStepFieldsProps } from './shared.js';

interface AgentOption {
  name: string;
  paused: boolean;
  app_slug: string | null;
  owner: string | null;
  is_template: boolean;
}

/**
 * Fields of the `agent` action step (ADR 0510): Core agent, task, variables. The result
 * (`answer`, `data`, `runId`, `approvals`) is under `${vars.resultKey}`.
 */
export default function AgentActionFields({ step, update }: ActionStepFieldsProps) {
  const { t } = useTranslation();
  const { data } = useQuery({
    queryKey: ['agenten', 'liste'],
    queryFn: () => api.get<{ data: { agents: AgentOption[] } }>('/api/agenten'),
    select: (r) => r.data.agents.filter((a) => !a.owner && !a.is_template),
  });
  return (
    <>
      <Field label={t('workflows.step.agent')}>
        <select
          value={step.agent}
          onChange={(e) => update({ agent: e.target.value })}
          className={inputCls}
        >
          <option value="">{t('workflows.step.agentSelect')}</option>
          {(data ?? []).map((a) => (
            <option key={a.name} value={a.name}>
              {a.name}
              {a.app_slug ? ` (${a.app_slug})` : ''}
              {a.paused ? ` — ${t('workflows.step.agentPaused')}` : ''}
            </option>
          ))}
        </select>
      </Field>
      <Field label={t('workflows.step.agentQuestion')}>
        <textarea
          value={step.agentQuestion}
          onChange={(e) => update({ agentQuestion: e.target.value })}
          rows={3}
          placeholder="${vars.auftrag}"
          className={`${monoCls} resize-y`}
        />
      </Field>
      <Field label={t('actions.step.resultKey')}>
        <input
          type="text"
          value={step.resultKey}
          onChange={(e) => update({ resultKey: e.target.value })}
          className={monoCls}
        />
      </Field>
      <Field label={t('workflows.step.agentVariables')}>
        <textarea
          value={step.agentVariables}
          onChange={(e) => update({ agentVariables: e.target.value })}
          rows={2}
          placeholder='{"ton": "${vars.ton}"}'
          className={`${monoCls} resize-y`}
        />
      </Field>
      <Hint>{t('actions.step.agentHint')}</Hint>
    </>
  );
}
