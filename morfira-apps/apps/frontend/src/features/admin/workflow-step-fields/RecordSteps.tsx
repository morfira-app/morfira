import { useTranslation } from 'react-i18next';
import { Field, inputCls, monoCls, type WorkflowStepFieldsProps } from './shared.js';

/** Shared fields of the types upsert_record/delete_record (one component, several registry entries). */
export default function RecordSteps({ step, apps, update }: WorkflowStepFieldsProps) {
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
        <Field label={t('actions.step.collection')} className="flex-1">
          <input
            type="text"
            value={step.collection}
            onChange={(e) => update({ collection: e.target.value })}
            placeholder="contacts"
            className={monoCls}
          />
        </Field>
        <Field
          label={
            step.type === 'delete_record'
              ? t('actions.step.recordKey')
              : t('actions.step.recordKeyOptional')
          }
          className="flex-1"
        >
          <input
            type="text"
            value={step.recordKey}
            onChange={(e) => update({ recordKey: e.target.value })}
            placeholder="${vars.id}"
            className={monoCls}
          />
        </Field>
      </div>
      {step.type === 'upsert_record' && (
        <Field label={t('actions.step.dataMap')}>
          <textarea
            value={step.dataMap}
            onChange={(e) => update({ dataMap: e.target.value })}
            rows={4}
            placeholder={'{\n  "name": "${vars.name}"\n}'}
            className={`${monoCls} resize-y`}
          />
        </Field>
      )}
      <Field label={t('actions.step.resultKeyOptional')}>
        <input
          type="text"
          value={step.resultKey}
          onChange={(e) => update({ resultKey: e.target.value })}
          className={monoCls}
        />
      </Field>
    </>
  );
}
