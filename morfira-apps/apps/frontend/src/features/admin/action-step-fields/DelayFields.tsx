import { useTranslation } from 'react-i18next';

import { Field, inputCls, type ActionStepFieldsProps } from './shared.js';

/** Fields of the `delay` step (backend: `steps.ts`). */
export default function DelayFields({ step, update }: ActionStepFieldsProps) {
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
