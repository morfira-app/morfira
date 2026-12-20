import { useTranslation } from 'react-i18next';
import { Field, inputCls, monoCls, type WorkflowStepFieldsProps } from './shared.js';

/** Fields of the `set_subject` step (ADR 0417): bind the run to a record. */
export default function SetSubjectFields({ step, apps, update }: WorkflowStepFieldsProps) {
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
            placeholder="angebote"
            className={monoCls}
          />
        </Field>
      </div>
      <Field label={t('actions.step.recordKey')}>
        <input
          type="text"
          value={step.recordKey}
          onChange={(e) => update({ recordKey: e.target.value })}
          placeholder="${vars.angebot.record_key}"
          className={monoCls}
        />
      </Field>
      <p className="text-xs text-gray-400 dark:text-gray-500">
        {t('workflows.step.setSubjectHint')}
      </p>
    </>
  );
}
