import { useTranslation } from 'react-i18next';

import EmailAttachmentsField from '../EmailAttachmentsField.js';
import { Field, inputCls, monoCls, type WorkflowStepFieldsProps } from './shared.js';

/** A workflow passes files on via variables or loads them from a target app. */
const WORKFLOW_ATTACHMENT_SOURCES = ['var', 'resource'] as const;

/** Fields of the `send_email` workflow step (extracted from WorkflowStepFields.tsx). */
export default function SendEmailFields({ step, apps, update }: WorkflowStepFieldsProps) {
  const { t } = useTranslation();
  const needsApp = step.attachments.some((a) => a.source === 'resource');
  return (
    <>
      <div className="flex gap-2">
        <Field label={t('actions.step.to')} className="flex-1">
          <input
            type="text"
            value={step.to}
            onChange={(e) => update({ to: e.target.value })}
            placeholder="${vars.email}"
            className={monoCls}
          />
        </Field>
        <Field label={t('actions.step.subject')} className="flex-1">
          <input
            type="text"
            value={step.subject}
            onChange={(e) => update({ subject: e.target.value })}
            className={inputCls}
          />
        </Field>
      </div>
      <Field label={t('actions.step.body')}>
        <textarea
          value={step.body}
          onChange={(e) => update({ body: e.target.value })}
          rows={3}
          className={`${inputCls} resize-y`}
        />
      </Field>
      <label className="flex items-center gap-2 text-sm text-gray-600 dark:text-gray-300">
        <input
          type="checkbox"
          checked={step.html}
          onChange={(e) => update({ html: e.target.checked })}
        />
        {t('actions.step.emailHtml')}
      </label>
      <EmailAttachmentsField
        value={step.attachments}
        sources={WORKFLOW_ATTACHMENT_SOURCES}
        onChange={(attachments) => update({ attachments })}
      />
      {/* The target app belongs to saved files — without such attachments the step needs none. */}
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
      <Field label={t('actions.step.emailReceiptKey')}>
        <input
          type="text"
          value={step.resultKey}
          onChange={(e) => update({ resultKey: e.target.value })}
          placeholder="versand"
          className={monoCls}
        />
      </Field>
    </>
  );
}
