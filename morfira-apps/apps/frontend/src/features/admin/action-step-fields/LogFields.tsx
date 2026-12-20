import { useTranslation } from 'react-i18next';

import { LOG_LEVELS, type LogLevel } from '../action-steps.js';
import { Field, inputCls, monoCls, type ActionStepFieldsProps } from './shared.js';

/** Fields of the `log` step (backend: `steps.ts`). */
export default function LogFields({ step, update }: ActionStepFieldsProps) {
  const { t } = useTranslation();
  return (
    <div className="flex gap-2">
      <Field label={t('actions.step.level')} className="w-32">
        <select
          value={step.logLevel}
          onChange={(e) => update({ logLevel: e.target.value as LogLevel })}
          className={inputCls}
        >
          {LOG_LEVELS.map((lv) => (
            <option key={lv} value={lv}>
              {lv}
            </option>
          ))}
        </select>
      </Field>
      <Field label={t('actions.step.message')} className="flex-1">
        <input
          type="text"
          value={step.message}
          onChange={(e) => update({ message: e.target.value })}
          placeholder="${vars.x}"
          className={monoCls}
        />
      </Field>
    </div>
  );
}
