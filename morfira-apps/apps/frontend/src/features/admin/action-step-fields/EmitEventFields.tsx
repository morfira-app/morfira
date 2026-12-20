import { useTranslation } from 'react-i18next';

import { Field, inputCls, monoCls, type ActionStepFieldsProps } from './shared.js';

/** Fields of the `emit_event` step incl. the server event bridge `broadcast` (ADR 0057). */
export default function EmitEventFields({ step, update }: ActionStepFieldsProps) {
  const { t } = useTranslation();
  return (
    <>
      <Field label={t('actions.step.eventName')}>
        <input
          type="text"
          value={step.eventName}
          onChange={(e) => update({ eventName: e.target.value })}
          placeholder="reload"
          className={inputCls}
        />
      </Field>
      <Field label={t('actions.step.payload')}>
        <textarea
          value={step.payload}
          onChange={(e) => update({ payload: e.target.value })}
          rows={2}
          placeholder="{ }"
          className={`${monoCls} resize-y`}
        />
      </Field>
      <label className="flex items-center gap-1.5 text-xs text-gray-600 dark:text-gray-300 cursor-pointer">
        <input
          type="checkbox"
          checked={step.broadcast}
          onChange={(e) => update({ broadcast: e.target.checked })}
          className="rounded border-gray-300 dark:border-gray-600 text-blue-600 dark:text-blue-400"
        />
        {t('actions.step.broadcast')}
      </label>
    </>
  );
}
