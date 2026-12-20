import { useTranslation } from 'react-i18next';
import { Field, inputCls, monoCls, type WorkflowStepFieldsProps } from './shared.js';

/** Fields of the `ai_summarize` workflow step (extracted from WorkflowStepFields.tsx). */
export default function AiSummarizeFields({ step, update }: WorkflowStepFieldsProps) {
  const { t } = useTranslation();
  return (
    <>
      <div className="flex gap-2">
        <Field label={t('actions.step.sourceKey')} className="flex-1">
          <input
            type="text"
            value={step.sourceKey}
            onChange={(e) => update({ sourceKey: e.target.value })}
            placeholder="rows"
            className={monoCls}
          />
        </Field>
        <Field label={t('actions.step.resultKey')} className="flex-1">
          <input
            type="text"
            value={step.resultKey}
            onChange={(e) => update({ resultKey: e.target.value })}
            placeholder="summary"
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
      </div>
      <Field label={t('actions.step.promptTemplate')}>
        <textarea
          value={step.promptTemplate}
          onChange={(e) => update({ promptTemplate: e.target.value })}
          rows={3}
          placeholder={'Fasse die offenen Tickets zusammen.'}
          className={`${monoCls} resize-y`}
        />
      </Field>
      <p className="text-xs text-gray-400 dark:text-gray-500">{t('actions.step.aiHint')}</p>
    </>
  );
}
