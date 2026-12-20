import { useTranslation } from 'react-i18next';
import { OPERATORS, type ConditionOperator } from '../action-steps.js';
import { Field, inputCls, monoCls, type WorkflowStepFieldsProps } from './shared.js';

/** Fields of the `condition` workflow step (extracted from WorkflowStepFields.tsx). */
export default function ConditionFields({ step, update }: WorkflowStepFieldsProps) {
  const { t } = useTranslation();
  return (
    <div className="flex gap-2">
      <Field label={t('actions.step.left')} className="flex-1">
        <input
          type="text"
          value={step.left}
          onChange={(e) => update({ left: e.target.value })}
          placeholder="${vars.x}"
          className={monoCls}
        />
      </Field>
      <Field label={t('actions.step.operator')} className="w-28">
        <select
          value={step.operator}
          onChange={(e) => update({ operator: e.target.value as ConditionOperator })}
          className={inputCls}
        >
          {OPERATORS.map((op) => (
            <option key={op} value={op}>
              {op}
            </option>
          ))}
        </select>
      </Field>
      <Field label={t('actions.step.right')} className="flex-1">
        <input
          type="text"
          value={step.right}
          onChange={(e) => update({ right: e.target.value })}
          className={monoCls}
        />
      </Field>
      <Field label={t('actions.step.onFalse')} className="w-32">
        <select
          value={step.onFalse}
          onChange={(e) => update({ onFalse: e.target.value as 'stop' | 'continue' })}
          className={inputCls}
        >
          <option value="stop">{t('actions.onFalse.stop')}</option>
          <option value="continue">{t('actions.onFalse.continue')}</option>
        </select>
      </Field>
    </div>
  );
}
