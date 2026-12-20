import { useTranslation } from 'react-i18next';

import { Field, Hint, monoCls, type ActionStepFieldsProps } from './shared.js';

/**
 * Shared fields of the document steps `load_resource`/`ocr_extract`/`ai_vision_extract`
 * (backend: `steps-documents.ts`, ADR 0033) — all three start from a resource;
 * `sourceKey`/`mimeType` additionally allow bytes from the run context.
 */
export default function DocumentSteps({ step, update }: ActionStepFieldsProps) {
  const { t } = useTranslation();

  if (step.type === 'load_resource') {
    return (
      <>
        <Field label={t('actions.step.resourceId')}>
          <input
            type="text"
            value={step.resourceId}
            onChange={(e) => update({ resourceId: e.target.value })}
            placeholder="${vars.resourceId}"
            className={monoCls}
          />
        </Field>
        <Field label={t('actions.step.resultKey')}>
          <input
            type="text"
            value={step.resultKey}
            onChange={(e) => update({ resultKey: e.target.value })}
            placeholder="doc"
            className={monoCls}
          />
        </Field>
        <Hint>{t('actions.step.loadResourceHint')}</Hint>
      </>
    );
  }

  const isOcr = step.type === 'ocr_extract';
  return (
    <>
      <div className="flex gap-2">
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
            placeholder={isOcr ? 'text' : 'fields'}
            className={monoCls}
          />
        </Field>
      </div>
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
            placeholder={isOcr ? 'image/png' : 'application/pdf'}
            className={monoCls}
          />
        </Field>
        {isOcr && (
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
      {!isOcr && (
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
      <Hint>{isOcr ? t('actions.step.ocrHint') : t('actions.step.visionHint')}</Hint>
    </>
  );
}
