import { useTranslation } from 'react-i18next';

import { ModelSelect } from '../ModelSelect.js';
import { Field, Hint, monoCls, type ActionStepFieldsProps } from './shared.js';

/** Fields of the free `ai_generate` step (backend: `steps-ai.ts`). */
export default function AiGenerateFields({ step, appId, update }: ActionStepFieldsProps) {
  const { t } = useTranslation();
  return (
    <>
      <Field label={t('actions.step.prompt')}>
        <textarea
          value={step.prompt}
          onChange={(e) => update({ prompt: e.target.value })}
          rows={3}
          placeholder={t('actions.step.promptBeispiel')}
          className={`${monoCls} resize-y`}
        />
      </Field>
      <Field label={t('actions.step.systemPrompt')}>
        <textarea
          value={step.systemPrompt}
          onChange={(e) => update({ systemPrompt: e.target.value })}
          rows={2}
          className={`${monoCls} resize-y`}
        />
      </Field>
      <div className="flex gap-2">
        <Field label={t('actions.step.resultKey')} className="flex-1">
          <input
            type="text"
            value={step.resultKey}
            onChange={(e) => update({ resultKey: e.target.value })}
            placeholder="answer"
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
        <Field label={t('actions.step.temperature')} className="w-28">
          <input
            type="number"
            step="0.1"
            value={step.temperature}
            onChange={(e) => update({ temperature: e.target.value })}
            placeholder="0.7"
            className={monoCls}
          />
        </Field>
      </div>
      <Field label={t('ai.stepModel')}>
        <ModelSelect value={step.model} onChange={(v) => update({ model: v })} appId={appId} />
      </Field>
      <Hint>{t('actions.step.aiHint')}</Hint>
    </>
  );
}
