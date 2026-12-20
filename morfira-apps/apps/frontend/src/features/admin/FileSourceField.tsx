import { useTranslation } from 'react-i18next';

import { Field, inputCls, monoCls } from './action-step-fields/shared.js';
import type { EditableEmailAttachment, EmailAttachmentSource } from './email-attachments.js';

/**
 * **One** file from one of the attachment sources (stored resource, variable, export of this run) —
 * the visual part of a ZUGFeRD invoice (ADR 0318) and the incoming invoice of `e_invoice_read`
 * (ADR 0319). Stacked like the attachments, because the sidebar is narrow; without a name field, since the
 * file does not continue under its own name.
 */
export default function FileSourceField({
  label,
  value,
  sources,
  placeholders,
  onChange,
}: {
  label: string;
  value: EditableEmailAttachment | undefined;
  sources: readonly EmailAttachmentSource[];
  /** Placeholder of the reference per source — shows what belongs there. */
  placeholders: Partial<Record<EmailAttachmentSource, string>>;
  onChange: (next: EditableEmailAttachment) => void;
}) {
  const { t } = useTranslation();
  return (
    <Field label={label}>
      <div className="space-y-1">
        <select
          value={value?.source ?? ''}
          onChange={(e) =>
            onChange({ source: e.target.value as EmailAttachmentSource, ref: '', filename: '' })
          }
          aria-label={t('actions.step.attachmentSource')}
          className={inputCls}
        >
          {!value && <option value="">—</option>}
          {sources.map((s) => (
            <option key={s} value={s}>
              {t(`actions.step.attachmentSourceLabel.${s}`)}
            </option>
          ))}
        </select>
        {value && (
          <input
            type={value.source === 'artifact' ? 'number' : 'text'}
            value={value.ref}
            onChange={(e) => onChange({ ...value, ref: e.target.value })}
            placeholder={
              value.source === 'artifact'
                ? t('actions.step.artifactIndexLast')
                : (placeholders[value.source] ?? '')
            }
            aria-label={t(`actions.step.attachmentRef.${value.source}`)}
            title={t(`actions.step.attachmentRef.${value.source}`)}
            className={monoCls}
          />
        )}
      </div>
    </Field>
  );
}
