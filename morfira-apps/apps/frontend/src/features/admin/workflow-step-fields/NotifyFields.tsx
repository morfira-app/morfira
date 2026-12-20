import { useTranslation } from 'react-i18next';
import type { EditableWorkflowStep } from '../workflow-steps.js';
import { Field, inputCls, monoCls, type WorkflowStepFieldsProps } from './shared.js';

/** Fields of the `notify` workflow step (extracted from WorkflowStepFields.tsx). */
export default function NotifyFields({ step, apps, update }: WorkflowStepFieldsProps) {
  const { t } = useTranslation();
  return (
    <>
      <div className="flex gap-2">
        <Field label={t('workflows.step.targetApp')} className="flex-1">
          <select
            value={step.targetAppId}
            onChange={(e) => update({ targetAppId: e.target.value })}
            className={inputCls}
          >
            <option value="">{t('workflows.step.selectApp')}</option>
            {apps.map((a) => (
              <option key={a.id} value={String(a.id)}>
                {a.name}
              </option>
            ))}
          </select>
        </Field>
        <Field label={t('workflows.step.level')} className="w-32">
          <select
            value={step.level}
            onChange={(e) => update({ level: e.target.value as EditableWorkflowStep['level'] })}
            className={inputCls}
          >
            {(['info', 'success', 'warning', 'error'] as const).map((lvl) => (
              <option key={lvl} value={lvl}>
                {t(`workflows.level.${lvl}`)}
              </option>
            ))}
          </select>
        </Field>
        <Field label={t('workflows.step.recipient')} className="w-48">
          <input
            type="text"
            value={step.recipient}
            onChange={(e) => update({ recipient: e.target.value })}
            placeholder="${vars.user}"
            className={monoCls}
          />
        </Field>
      </div>
      <Field label={t('workflows.step.title')}>
        <input
          type="text"
          value={step.title}
          onChange={(e) => update({ title: e.target.value })}
          className={inputCls}
        />
      </Field>
      <Field label={t('workflows.step.body')}>
        <textarea
          value={step.body}
          onChange={(e) => update({ body: e.target.value })}
          rows={2}
          className={`${inputCls} resize-y`}
        />
      </Field>
    </>
  );
}
