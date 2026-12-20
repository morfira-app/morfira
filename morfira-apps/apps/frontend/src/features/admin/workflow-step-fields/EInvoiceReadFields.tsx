import { useTranslation } from 'react-i18next';

import EInvoiceReadFields from '../EInvoiceReadFields.js';
import { Field, inputCls, type WorkflowStepFieldsProps } from './shared.js';

/** A workflow reads the file from a target app (the usual case after intake) or a variable. */
const WORKFLOW_SOURCES = ['resource', 'var'] as const;

/** Fields of the `e_invoice_read` workflow step (ADR 0319) — as in the action, plus target app. */
export default function EInvoiceReadWorkflowFields({
  step,
  apps,
  update,
}: WorkflowStepFieldsProps) {
  const { t } = useTranslation();
  const needsApp = step.readFile.some((a) => a.source === 'resource');
  return (
    <>
      <EInvoiceReadFields step={step} update={update} sources={WORKFLOW_SOURCES} resultRequired />
      {needsApp && (
        <Field label={t('workflows.step.attachmentApp')}>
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
      )}
    </>
  );
}
