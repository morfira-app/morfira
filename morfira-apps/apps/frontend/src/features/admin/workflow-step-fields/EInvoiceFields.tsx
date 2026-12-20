import { useTranslation } from 'react-i18next';

import EInvoiceFields from '../EInvoiceFields.js';
import { Field, inputCls, type WorkflowStepFieldsProps } from './shared.js';

/** A workflow passes files on via variables or loads them from a target app. */
const WORKFLOW_SOURCES = ['var', 'resource'] as const;

/** Fields of the `e_invoice` workflow step (ADR 0315) — as in the action, plus target app for attachments. */
export default function EInvoiceWorkflowFields({ step, apps, update }: WorkflowStepFieldsProps) {
  const { t } = useTranslation();
  const needsApp = [...step.attachments, ...step.invoicePdf].some((a) => a.source === 'resource');
  return (
    <>
      <EInvoiceFields step={step} update={update} sources={WORKFLOW_SOURCES} resultRequired />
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
