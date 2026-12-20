import { useTranslation } from 'react-i18next';
import { Field, inputCls, monoCls, type WorkflowStepFieldsProps } from './shared.js';

/** Fields of the `ai_completion` workflow step (extracted from WorkflowStepFields.tsx). */
export default function AiCompletionFields({ step, update }: WorkflowStepFieldsProps) {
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
      <Field label={t('workflows.step.prompt')}>
        <textarea
          value={step.prompt}
          onChange={(e) => update({ prompt: e.target.value })}
          rows={3}
          placeholder="${vars.text}"
          className={`${monoCls} resize-y`}
        />
      </Field>
      <div className="flex gap-2">
        <Field label={t('actions.step.resultKeyOptional')} className="flex-1">
          <input
            type="text"
            value={step.resultKey}
            onChange={(e) => update({ resultKey: e.target.value })}
            className={monoCls}
          />
        </Field>
        <Field label={t('workflows.step.maxTokens')} className="w-28">
          <input
            type="number"
            value={step.maxTokens}
            onChange={(e) => update({ maxTokens: e.target.value })}
            className={inputCls}
          />
        </Field>
        <Field label={t('workflows.step.temperature')} className="w-28">
          <input
            type="number"
            step="0.1"
            min="0"
            max="1"
            value={step.temperature}
            onChange={(e) => update({ temperature: e.target.value })}
            className={inputCls}
          />
        </Field>
      </div>
    </>
  );
}
