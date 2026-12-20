import { useTranslation } from 'react-i18next';
import { Field, monoCls, type WorkflowStepFieldsProps } from './shared.js';

/** Shared fields of the types ai_classify/ai_extract (one component, several registry entries). */
export default function AiDataSteps({ step, update }: WorkflowStepFieldsProps) {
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
            placeholder="rows"
            className={monoCls}
          />
        </Field>
        <Field label={t('actions.step.textColumn')} className="flex-1">
          <input
            type="text"
            value={step.textColumn}
            onChange={(e) => update({ textColumn: e.target.value })}
            placeholder="text"
            className={monoCls}
          />
        </Field>
      </div>
      {step.type === 'ai_classify' ? (
        <>
          <Field label={t('actions.step.resultColumn')}>
            <input
              type="text"
              value={step.resultColumn}
              onChange={(e) => update({ resultColumn: e.target.value })}
              placeholder="category"
              className={monoCls}
            />
          </Field>
          <Field label={t('actions.step.categories')}>
            <textarea
              value={step.categories}
              onChange={(e) => update({ categories: e.target.value })}
              rows={2}
              placeholder={'["Bug", "Feature", "Frage"]'}
              className={`${monoCls} resize-y`}
            />
          </Field>
        </>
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
      <p className="text-xs text-gray-400 dark:text-gray-500">{t('actions.step.aiHint')}</p>
    </>
  );
}
