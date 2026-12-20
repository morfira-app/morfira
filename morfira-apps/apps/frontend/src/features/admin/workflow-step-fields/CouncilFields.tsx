import { useTranslation } from 'react-i18next';
import { Field, inputCls, monoCls, type WorkflowStepFieldsProps } from './shared.js';

/**
 * Fields of the `council` workflow step (Core ADR 020). The shared
 * `ModelSelect` further down in the panel chooses the model — there a council is one of the setups that Core's
 * gateway lists as models.
 */
export default function CouncilFields({ step, update }: WorkflowStepFieldsProps) {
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
          placeholder="${vars.thema}"
          className={`${monoCls} resize-y`}
        />
      </Field>
      <div className="flex gap-2">
        <Field label={t('actions.step.resultKey')} className="flex-1">
          <input
            type="text"
            value={step.resultKey}
            onChange={(e) => update({ resultKey: e.target.value })}
            className={monoCls}
          />
        </Field>
        <Field label={t('workflows.step.consensusThreshold')} className="w-40">
          <input
            type="number"
            step="0.05"
            min="0"
            max="1"
            value={step.consensusThreshold}
            onChange={(e) => update({ consensusThreshold: e.target.value })}
            className={inputCls}
          />
        </Field>
      </div>
      <p className="text-xs text-gray-500 dark:text-gray-400">
        {t('workflows.step.councilBranchHint')}
      </p>
    </>
  );
}
