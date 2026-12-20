import { useQuery } from '@tanstack/react-query';
import { useTranslation } from 'react-i18next';

import { api } from '../../../lib/api-client.js';
import { Field, inputCls, monoCls, type WorkflowStepFieldsProps } from './shared.js';

interface AgentOption {
  name: string;
  profile: string;
  paused: boolean;
  app_slug: string | null;
  owner: string | null;
  is_template: boolean;
  has_output_schema: boolean;
}

interface AgentParameter {
  name: string;
  mode: 'choice' | 'free';
  default: unknown;
  choices?: unknown[];
}

/**
 * Fields of the `agent` step (ADR 0510): which Core agent, which task, which variables.
 * Only variables that the agent releases (`param_policy`) are offered — checking happens anyway in
 * Core, on every run.
 */
export default function AgentFields({ step, update }: WorkflowStepFieldsProps) {
  const { t } = useTranslation();
  const { data } = useQuery({
    queryKey: ['agenten', 'liste'],
    queryFn: () =>
      api.get<{ data: { agents: AgentOption[]; agentsEnabled: boolean } }>('/api/agenten'),
    select: (r) => r.data,
  });
  const { data: detail } = useQuery({
    queryKey: ['agenten', 'detail', step.agent],
    queryFn: () =>
      api.get<{ data: { parameters?: AgentParameter[] } }>(
        `/api/agenten/${encodeURIComponent(step.agent)}`
      ),
    select: (r) => r.data,
    enabled: step.agent !== '',
  });
  // Personal agents and templates do not belong in an app's flow.
  const agenten = (data?.agents ?? []).filter((a) => !a.owner && !a.is_template);
  const gewaehlt = agenten.find((a) => a.name === step.agent);
  const parameter = detail?.parameters ?? [];

  return (
    <>
      <Field label={t('workflows.step.agent')}>
        <select
          value={step.agent}
          onChange={(e) => update({ agent: e.target.value })}
          className={inputCls}
        >
          <option value="">{t('workflows.step.agentSelect')}</option>
          {agenten.map((a) => (
            <option key={a.name} value={a.name}>
              {a.name}
              {a.app_slug ? ` (${a.app_slug})` : ''}
              {a.paused ? ` — ${t('workflows.step.agentPaused')}` : ''}
            </option>
          ))}
        </select>
      </Field>
      {gewaehlt?.profile && (
        <p className="text-xs text-gray-500 dark:text-gray-400">{gewaehlt.profile}</p>
      )}
      <Field label={t('workflows.step.agentQuestion')}>
        <textarea
          value={step.question}
          onChange={(e) => update({ question: e.target.value })}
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
          rows={3}
          placeholder='{"ton": "${vars.ton}"}'
          className={`${monoCls} resize-y`}
        />
      </Field>
      {parameter.length > 0 ? (
        <ul className="space-y-0.5 text-xs text-gray-500 dark:text-gray-400">
          {parameter.map((p) => (
            <li key={p.name}>
              <code>{p.name}</code> —{' '}
              {p.mode === 'choice'
                ? t('workflows.step.agentParamChoice', {
                    werte: (p.choices ?? []).map(String).join(', '),
                  })
                : t('workflows.step.agentParamFree')}
            </li>
          ))}
        </ul>
      ) : (
        step.agent !== '' && (
          <p className="text-xs text-gray-500 dark:text-gray-400">
            {t('workflows.step.agentParamNone')}
          </p>
        )
      )}
      <p className="text-xs text-gray-500 dark:text-gray-400">
        {gewaehlt?.has_output_schema
          ? t('workflows.step.agentResultData')
          : t('workflows.step.agentResultText')}{' '}
        {t('workflows.step.agentBranchHint')}
      </p>
    </>
  );
}
