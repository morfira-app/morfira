import { useQuery } from '@tanstack/react-query';
import { useTranslation } from 'react-i18next';

import { api } from '../../../lib/api-client.js';
import { Field, Hint, inputCls, monoCls, type ActionStepFieldsProps } from './shared.js';

/** A codeless macro, as `AdminStepTypes` maintains it as data (G7 v2, ADR 0003). */
interface StepTypeManifest {
  typeKey: string;
  label: string;
  params: { key: string; label: string; default?: string }[];
}

/**
 * Fields of the generic `macro` step (backend: `macro-steps.ts`): the parameter inputs
 * arise from the chosen manifest — a new macro needs no code here.
 */
export default function MacroFields({ step, update }: ActionStepFieldsProps) {
  const { t } = useTranslation();
  const { data: stepTypes } = useQuery({
    queryKey: ['admin-action-step-types'],
    queryFn: () => api.get<{ data: StepTypeManifest[] }>(`/api/admin/action-step-types`),
    select: (r) => r.data,
  });

  const manifest = stepTypes?.find((m) => m.typeKey === step.macroType);
  let paramValues: Record<string, string> = {};
  try {
    paramValues = step.macroParams.trim()
      ? (JSON.parse(step.macroParams) as Record<string, string>)
      : {};
  } catch {
    paramValues = {};
  }
  const setParam = (key: string, val: string) =>
    update({ macroParams: JSON.stringify({ ...paramValues, [key]: val }) });

  return (
    <>
      <Field label={t('actions.step.macroType')}>
        <select
          value={step.macroType}
          onChange={(e) => update({ macroType: e.target.value, macroParams: '' })}
          className={inputCls}
        >
          <option value="">{t('actions.step.macroTypeSelect')}</option>
          {(stepTypes ?? []).map((m) => (
            <option key={m.typeKey} value={m.typeKey}>
              {m.label}
            </option>
          ))}
        </select>
      </Field>
      {manifest?.params.map((p) => (
        <Field key={p.key} label={p.label}>
          <input
            type="text"
            value={paramValues[p.key] ?? ''}
            onChange={(e) => setParam(p.key, e.target.value)}
            placeholder={p.default ?? '${...}'}
            className={monoCls}
          />
        </Field>
      ))}
      {(!stepTypes || stepTypes.length === 0) && <Hint>{t('actions.step.macroEmpty')}</Hint>}
      <Field label={t('actions.step.resultKeyOptional')}>
        <input
          type="text"
          value={step.resultKey}
          onChange={(e) => update({ resultKey: e.target.value })}
          className={monoCls}
        />
      </Field>
    </>
  );
}
