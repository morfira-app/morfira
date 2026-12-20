import { useTranslation } from 'react-i18next';

import { NOTIFY_LEVELS, type NotifyLevel } from '../action-steps.js';
import { Field, inputCls, monoCls, type ActionStepFieldsProps } from './shared.js';

/** Fields of the `notify` step (backend: `steps.ts`). */
export default function NotifyFields({ step, update }: ActionStepFieldsProps) {
  const { t } = useTranslation();
  return (
    <>
      <div className="flex gap-2">
        <Field label={t('actions.step.level')} className="w-36">
          <select
            value={step.level}
            onChange={(e) => update({ level: e.target.value as NotifyLevel })}
            className={inputCls}
          >
            {NOTIFY_LEVELS.map((lv) => (
              <option key={lv} value={lv}>
                {t(`actions.level.${lv}`)}
              </option>
            ))}
          </select>
        </Field>
        <Field label={t('actions.step.title')} className="flex-1">
          <input
            type="text"
            value={step.title}
            onChange={(e) => update({ title: e.target.value })}
            className={inputCls}
          />
        </Field>
      </div>
      <Field label={t('actions.step.body')}>
        <input
          type="text"
          value={step.body}
          onChange={(e) => update({ body: e.target.value })}
          className={inputCls}
        />
      </Field>
      <Field label={t('actions.step.recipient')}>
        <input
          type="text"
          value={step.recipient}
          onChange={(e) => update({ recipient: e.target.value })}
          placeholder="${user.USERNAME}"
          className={monoCls}
        />
      </Field>
    </>
  );
}
