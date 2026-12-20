import { useTranslation } from 'react-i18next';
import { Field, inputCls, type WorkflowStepFieldsProps } from './shared.js';
import WartepunktFields from './WartepunktFields.js';

/** Fields of the `approval` workflow step (extracted from WorkflowStepFields.tsx). */
export default function ApprovalFields(props: WorkflowStepFieldsProps) {
  const { step, update } = props;
  const { t } = useTranslation();
  return (
    <>
      <Field label={t('workflows.step.approvalMessage')}>
        <textarea
          value={step.message}
          onChange={(e) => update({ message: e.target.value })}
          rows={2}
          placeholder={t('workflows.step.approvalPlaceholder')}
          className={`${inputCls} resize-y`}
        />
      </Field>
      <div className="flex gap-2">
        <Field label={t('workflows.step.assignToKind')} className="w-32">
          <select
            value={step.assignToKind}
            onChange={(e) => update({ assignToKind: e.target.value as 'user' | 'group' })}
            className={inputCls}
          >
            <option value="user">{t('workflows.step.assignUser')}</option>
            <option value="group">{t('workflows.step.assignGroup')}</option>
          </select>
        </Field>
        <Field label={t('workflows.step.assignToValue')} className="flex-1">
          <input
            type="text"
            value={step.assignToValue}
            onChange={(e) => update({ assignToValue: e.target.value })}
            placeholder={t('workflows.step.assignPlaceholder')}
            className={inputCls}
          />
        </Field>
      </div>
      <WartepunktFields {...props} />
    </>
  );
}
