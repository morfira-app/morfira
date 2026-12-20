import { useTranslation } from 'react-i18next';
import { Field, inputCls, monoCls, type WorkflowStepFieldsProps } from './shared.js';

/** Fields of the `ai_condition` workflow step (extracted from WorkflowStepFields.tsx). */
export default function AiConditionFields({ step, update }: WorkflowStepFieldsProps) {
  const { t } = useTranslation();
  return (
    <>
      <Field label={t('workflows.step.systemPrompt')}>
        <textarea
          value={step.systemPrompt}
          onChange={(e) => update({ systemPrompt: e.target.value })}
          rows={2}
          className={`${inputCls} resize-y`}
        />
      </Field>
      <Field label={t('workflows.step.question')}>
        <textarea
          value={step.question}
          onChange={(e) => update({ question: e.target.value })}
          rows={3}
          placeholder="${vars.text}"
          className={`${monoCls} resize-y`}
        />
      </Field>
      <Field label={t('actions.step.resultKeyOptional')} className="w-48">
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
