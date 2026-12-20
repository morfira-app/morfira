import { useTranslation } from 'react-i18next';
import { Field, inputCls, type WorkflowStepFieldsProps } from './shared.js';

/** Fields of the `stop` workflow step (extracted from WorkflowStepFields.tsx). */
export default function StopFields({ step, update }: WorkflowStepFieldsProps) {
  const { t } = useTranslation();
  return (
    <Field label={t('workflows.step.stopMessage')}>
      <textarea
        value={step.message}
        onChange={(e) => update({ message: e.target.value })}
        rows={2}
        className={`${inputCls} resize-y`}
      />
    </Field>
  );
}
