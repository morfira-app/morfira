import { useTranslation } from 'react-i18next';

import { ModelSelect } from '../ModelSelect.js';
import { Field, Hint, monoCls, type ActionStepFieldsProps } from './shared.js';

/**
 * Shared fields of the row-wise AI enrichment `ai_classify`/`ai_extract` (backend:
 * `steps-ai.ts`, R2): both read a text column per row and write the result back.
 */
export default function AiDataSteps({ step, appId, update }: ActionStepFieldsProps) {
  const { t } = useTranslation();
  const isClassify = step.type === 'ai_classify';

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
            placeholder="rows"
            className={monoCls}
          />
        </Field>
        {!isClassify && (
          <Field label={t('actions.step.textColumn')} className="flex-1">
            <input
              type="text"
              value={step.textColumn}
              onChange={(e) => update({ textColumn: e.target.value })}
              placeholder="text"
              className={monoCls}
            />
          </Field>
        )}
      </div>
      {isClassify && (
        <div className="flex gap-2">
          <Field label={t('actions.step.textColumn')} className="flex-1">
            <input
              type="text"
              value={step.textColumn}
              onChange={(e) => update({ textColumn: e.target.value })}
              placeholder="text"
              className={monoCls}
            />
          </Field>
          <Field label={t('actions.step.resultColumn')} className="flex-1">
            <input
              type="text"
              value={step.resultColumn}
              onChange={(e) => update({ resultColumn: e.target.value })}
              placeholder="category"
              className={monoCls}
            />
          </Field>
        </div>
      )}
      {isClassify ? (
        <Field label={t('actions.step.categories')}>
          <textarea
            value={step.categories}
            onChange={(e) => update({ categories: e.target.value })}
            rows={3}
            placeholder={t('actions.step.categoriesBeispiel')}
            className={`${monoCls} resize-y`}
          />
        </Field>
      ) : (
        <Field label={t('actions.step.extractSchema')}>
          <textarea
            value={step.schemaText}
            onChange={(e) => update({ schemaText: e.target.value })}
            rows={3}
            placeholder={'{ "betrag": "number", "faellig_am": "date" }'}
            className={`${monoCls} resize-y`}
          />
        </Field>
      )}
      <Field label={t('ai.stepModel')}>
        <ModelSelect value={step.model} onChange={(v) => update({ model: v })} appId={appId} />
      </Field>
      <Hint>{t('actions.step.aiHint')}</Hint>
    </>
  );
}
