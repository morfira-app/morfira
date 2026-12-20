import { useTranslation } from 'react-i18next';
import { Field, inputCls, monoCls, type WorkflowStepFieldsProps } from './shared.js';

/** Fields of the `parallel` workflow step (extracted from WorkflowStepFields.tsx). */
export default function ParallelFields({ step, update }: WorkflowStepFieldsProps) {
  const { t } = useTranslation();
  return (
    <>
      <Field label={t('workflows.step.branches')}>
        <textarea
          value={step.branches}
          onChange={(e) => update({ branches: e.target.value })}
          rows={6}
          placeholder={'[\n  { "targetAppId": 1, "actionId": 2, "resultKey": "a" }\n]'}
          className={`${monoCls} resize-y`}
          spellCheck={false}
        />
      </Field>
      <Field label={t('workflows.step.maxConcurrency')} className="w-40">
        <input
          type="number"
          value={step.maxConcurrency}
          onChange={(e) => update({ maxConcurrency: e.target.value })}
          placeholder={t('workflows.step.maxConcurrencyPlaceholder')}
          className={inputCls}
        />
      </Field>
    </>
  );
}
