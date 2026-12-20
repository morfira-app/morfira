import { useTranslation } from 'react-i18next';

import { Field, monoCls, type ActionStepFieldsProps } from './shared.js';

/** Fields of the `set_variable` step (backend: `steps.ts`). */
export default function SetVariableFields({ step, update }: ActionStepFieldsProps) {
  const { t } = useTranslation();
  return (
    <div className="space-y-1">
      <div className="flex gap-2">
        <Field label={t('actions.step.varKey')} className="flex-1">
          <input
            type="text"
            value={step.key}
            onChange={(e) => update({ key: e.target.value })}
            className={monoCls}
          />
        </Field>
        <Field label={t('actions.step.varValue')} className="flex-1">
          <input
            type="text"
            value={step.value}
            onChange={(e) => update({ value: e.target.value })}
            placeholder="${page.elements.x.value}"
            className={monoCls}
          />
        </Field>
      </div>
      <p className="text-xs text-content-muted" data-testid="set-variable-hint">
        {t('actions.step.varValueHint')}
      </p>
    </div>
  );
}
