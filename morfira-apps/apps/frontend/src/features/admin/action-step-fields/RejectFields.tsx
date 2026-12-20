import { useTranslation } from 'react-i18next';

import { Field, inputCls, type ActionStepFieldsProps } from './shared.js';

/**
 * Fields of the `reject` step (backend: `steps.ts`, ADR 0387): the message to the user and the
 * form field it belongs to.
 */
export default function RejectFields({ step, update }: ActionStepFieldsProps) {
  const { t } = useTranslation();
  return (
    <>
      <Field label={t('actions.step.rejectMessage')}>
        <textarea
          value={step.message}
          onChange={(e) => update({ message: e.target.value })}
          rows={2}
          placeholder={t('actions.step.rejectMessagePlaceholder')}
          className={inputCls}
        />
      </Field>
      <Field label={t('actions.step.rejectField')}>
        <input
          type="text"
          value={step.field}
          onChange={(e) => update({ field: e.target.value })}
          placeholder={t('actions.step.rejectFieldPlaceholder')}
          className={inputCls}
        />
      </Field>
      <p className="text-xs text-content-faint">{t('actions.step.rejectHint')}</p>
    </>
  );
}
