import { useTranslation } from 'react-i18next';

import { ModelSelect } from '../ModelSelect.js';
import { Field, Hint, monoCls, type ActionStepFieldsProps } from './shared.js';

/** Fields of the `ai_summarize` step (backend: `steps-ai.ts`). */
export default function AiSummarizeFields({ step, appId, update }: ActionStepFieldsProps) {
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
        <Field label={t('actions.step.maxTokens')} className="w-28">
          <input
            type="number"
            value={step.maxTokens}
            onChange={(e) => update({ maxTokens: e.target.value })}
            placeholder="1000"
            className={monoCls}
          />
        </Field>
      </div>
      <Field label={t('actions.step.promptTemplate')}>
        <textarea
          value={step.promptTemplate}
          onChange={(e) => update({ promptTemplate: e.target.value })}
          rows={3}
          placeholder={t('actions.step.promptTemplateBeispiel')}
          className={`${monoCls} resize-y`}
        />
      </Field>
      <Field label={t('ai.stepModel')}>
        <ModelSelect value={step.model} onChange={(v) => update({ model: v })} appId={appId} />
      </Field>
      <Hint>{t('actions.step.aiHint')}</Hint>
    </>
  );
}
