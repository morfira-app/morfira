import { useTranslation } from 'react-i18next';
import type { LogLevel } from '../workflow-steps.js';
import { Field, inputCls, monoCls, type WorkflowStepFieldsProps } from './shared.js';

/** Fields of the `log` workflow step (extracted from WorkflowStepFields.tsx). */
export default function LogFields({ step, update }: WorkflowStepFieldsProps) {
  const { t } = useTranslation();
  const LOG_LEVELS: LogLevel[] = ['info', 'warn', 'error'];
  return (
    <div className="flex gap-2">
      <Field label={t('workflows.step.logLevel')} className="w-32">
        <select
          value={step.logLevel}
          onChange={(e) => update({ logLevel: e.target.value as LogLevel })}
          className={inputCls}
        >
          {LOG_LEVELS.map((lv) => (
            <option key={lv} value={lv}>
              {t(`workflows.logLevel.${lv}`)}
            </option>
          ))}
        </select>
      </Field>
      <Field label={t('workflows.step.logMessage')} className="flex-1">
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
