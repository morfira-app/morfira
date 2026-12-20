import { useTranslation } from 'react-i18next';
import { Field, inputCls, monoCls, type WorkflowStepFieldsProps } from './shared.js';

/** Fields of the `emit_event` workflow step (extracted from WorkflowStepFields.tsx). */
export default function EmitEventFields({ step, update }: WorkflowStepFieldsProps) {
  const { t } = useTranslation();
  return (
    <>
      <Field label={t('actions.step.eventName')}>
        <input
          type="text"
          value={step.eventName}
          onChange={(e) => update({ eventName: e.target.value })}
          placeholder="order:approved"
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
      {step.broadcast && (
        <Field label={t('actions.step.broadcastTargetApp')} className="w-40">
          <input
            type="number"
            value={step.targetAppId}
            onChange={(e) => update({ targetAppId: e.target.value })}
            placeholder="1"
            className={inputCls}
          />
        </Field>
      )}
    </>
  );
}
