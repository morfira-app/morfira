import { useTranslation } from 'react-i18next';
import { Field, inputCls, type WorkflowStepFieldsProps } from './shared.js';

/** Fields of the `delay` workflow step (extracted from WorkflowStepFields.tsx). */
export default function DelayFields({ step, update }: WorkflowStepFieldsProps) {
  const { t } = useTranslation();
  return (
    <Field label={t('actions.step.ms')} className="w-40">
      <input
        type="number"
        value={step.ms}
        onChange={(e) => update({ ms: e.target.value })}
        className={inputCls}
      />
    </Field>
  );
}
