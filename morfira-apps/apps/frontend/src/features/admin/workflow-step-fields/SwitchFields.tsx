import { useTranslation } from 'react-i18next';
import { Field, monoCls, type WorkflowStepFieldsProps } from './shared.js';

/** Fields of the `switch` workflow step (extracted from WorkflowStepFields.tsx). */
export default function SwitchFields({ step, update }: WorkflowStepFieldsProps) {
  const { t } = useTranslation();
  return (
    <>
      <Field label={t('actions.step.switchField')}>
        <input
          type="text"
          value={step.field}
          onChange={(e) => update({ field: e.target.value })}
          placeholder="${vars.status}"
          className={monoCls}
        />
      </Field>
      <Field label={t('actions.step.switchCases')}>
        <textarea
          value={step.cases}
          onChange={(e) => update({ cases: e.target.value })}
          rows={4}
          placeholder={'[{ "value": "OK", "handle": "ok" }, { "value": "WARN", "handle": "warn" }]'}
          className={`${monoCls} resize-y`}
        />
      </Field>
      <Field label={t('actions.step.switchDefaultHandle')}>
        <input
          type="text"
          value={step.defaultHandle}
          onChange={(e) => update({ defaultHandle: e.target.value })}
          placeholder="default"
          className={monoCls}
        />
      </Field>
      <p className="text-xs text-gray-400 dark:text-gray-500">{t('actions.step.switchHint')}</p>
    </>
  );
}
