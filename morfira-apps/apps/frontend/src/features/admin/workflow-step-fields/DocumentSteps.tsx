import { useTranslation } from 'react-i18next';
import { Field, inputCls, monoCls, type WorkflowStepFieldsProps } from './shared.js';

/** Shared fields of the types load_resource/ocr_extract/ai_vision_extract (one component, several registry entries). */
export default function DocumentSteps({ step, apps, update }: WorkflowStepFieldsProps) {
  const { t } = useTranslation();
  return (
    <>
      <div className="flex gap-2">
        <Field label={t('workflows.step.targetApp')} className="flex-1">
          <select
            value={step.targetAppId}
            onChange={(e) => update({ targetAppId: e.target.value })}
            className={inputCls}
          >
            <option value="">{t('workflows.step.selectApp')}</option>
            {apps.map((a) => (
              <option key={a.id} value={String(a.id)}>
                {a.name}
              </option>
            ))}
          </select>
        </Field>
        <Field label={t('actions.step.resourceId')} className="flex-1">
          <input
            type="text"
            value={step.resourceId}
            onChange={(e) => update({ resourceId: e.target.value })}
            placeholder="${vars.resourceId}"
            className={monoCls}
          />
        </Field>
        <Field label={t('actions.step.resultKey')} className="flex-1">
          <input
            type="text"
            value={step.resultKey}
            onChange={(e) => update({ resultKey: e.target.value })}
            placeholder={step.type === 'load_resource' ? 'doc' : 'fields'}
            className={monoCls}
          />
        </Field>
      </div>
      {step.type !== 'load_resource' && (
        <div className="flex gap-2">
          <Field label={t('actions.step.sourceKeyOptional')} className="flex-1">
            <input
              type="text"
              value={step.sourceKey}
              onChange={(e) => update({ sourceKey: e.target.value })}
              placeholder="scanBase64"
              className={monoCls}
            />
          </Field>
          <Field label={t('actions.step.mimeTypeOptional')} className="flex-1">
            <input
              type="text"
              value={step.mimeType}
              onChange={(e) => update({ mimeType: e.target.value })}
              placeholder={step.type === 'ocr_extract' ? 'image/png' : 'application/pdf'}
              className={monoCls}
            />
          </Field>
          {step.type === 'ocr_extract' && (
            <Field label={t('actions.step.ocrLanguages')} className="w-40">
              <input
                type="text"
                value={step.languages}
                onChange={(e) => update({ languages: e.target.value })}
                placeholder="deu, eng"
                className={monoCls}
              />
            </Field>
          )}
        </div>
      )}
      {step.type === 'ai_vision_extract' && (
        <>
          <Field label={t('actions.step.extractSchema')}>
            <textarea
              value={step.schemaText}
              onChange={(e) => update({ schemaText: e.target.value })}
              rows={3}
              placeholder={'{ "rechnungsnummer": "string", "betrag": "number" }'}
              className={`${monoCls} resize-y`}
            />
          </Field>
          <Field label={t('actions.step.visionPrompt')}>
            <textarea
              value={step.prompt}
              onChange={(e) => update({ prompt: e.target.value })}
              rows={2}
              placeholder={t('actions.step.visionPromptPlaceholder')}
              className={`${monoCls} resize-y`}
            />
          </Field>
        </>
      )}
      <p className="text-xs text-gray-400 dark:text-gray-500">
        {step.type === 'load_resource'
          ? t('actions.step.loadResourceHint')
          : step.type === 'ocr_extract'
            ? t('actions.step.ocrHint')
            : t('actions.step.visionHint')}
      </p>
    </>
  );
}
