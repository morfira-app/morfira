import { useTranslation } from 'react-i18next';

import { Hint } from '../action-step-fields/shared.js';
import { Field, inputCls, monoCls, type WorkflowStepFieldsProps } from './shared.js';

/**
 * Fields of the `save_resource` workflow step (ADR 0313): store a file from a variable — such as the PDF
 * from `render_report` — permanently as a resource of the target app.
 */
export default function SaveResourceFields({ step, apps, update }: WorkflowStepFieldsProps) {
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
        <Field label={t('actions.step.attachmentRef.var')} className="flex-1">
          <input
            type="text"
            value={step.sourceKey}
            onChange={(e) => update({ sourceKey: e.target.value })}
            placeholder="pdf"
            className={monoCls}
          />
        </Field>
      </div>
      <div className="flex gap-2">
        <Field label={t('actions.step.filename')} className="flex-1">
          <input
            type="text"
            value={step.filename}
            onChange={(e) => update({ filename: e.target.value })}
            placeholder="rechnung-${vars.nr}.pdf"
            className={monoCls}
          />
        </Field>
        <Field label={t('actions.step.resultKeyOptional')} className="flex-1">
          <input
            type="text"
            value={step.resultKey}
            onChange={(e) => update({ resultKey: e.target.value })}
            placeholder="datei"
            className={monoCls}
          />
        </Field>
      </div>
      <Field label={t('actions.step.retainYears')}>
        <input
          type="number"
          min={1}
          max={30}
          value={step.retainYears}
          onChange={(e) => update({ retainYears: e.target.value })}
          placeholder={t('actions.step.retainYearsNone')}
          className={monoCls}
        />
      </Field>
      <Hint>{t('workflows.step.saveResourceHint')}</Hint>
      <Hint>{t('actions.step.retainYearsHint')}</Hint>
    </>
  );
}
