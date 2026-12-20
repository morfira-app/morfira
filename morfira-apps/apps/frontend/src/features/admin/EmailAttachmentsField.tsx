import { useTranslation } from 'react-i18next';

import { Field, Hint, inputCls, monoCls } from './action-step-fields/shared.js';
import type { EditableEmailAttachment, EmailAttachmentSource } from './email-attachments.js';

/** Placeholder of the reference field per source — shows what belongs there. */
const REF_PLACEHOLDER: Record<EmailAttachmentSource, string> = {
  resource: '${vars.datei.id}',
  var: 'pdf',
  artifact: '',
};

/**
 * The attachments of the `send_email` step (ADR 0313) — the same building block in the action and in the
 * workflow editor; the workflow offers no exports “of this run” (`sources`). Each attachment
 * is stacked (source, reference, name one below the other), because the editor's sidebar is narrow.
 */
export default function EmailAttachmentsField({
  value,
  sources,
  onChange,
}: {
  value: EditableEmailAttachment[];
  sources: readonly EmailAttachmentSource[];
  onChange: (next: EditableEmailAttachment[]) => void;
}) {
  const { t } = useTranslation();
  const patch = (index: number, change: Partial<EditableEmailAttachment>) =>
    onChange(value.map((a, i) => (i === index ? { ...a, ...change } : a)));

  return (
    <Field label={t('actions.step.attachments')}>
      <div className="space-y-2">
        {value.map((a, i) => (
          <div key={i} className="space-y-1 rounded border border-edge p-2">
            {/* Stacked instead of side by side: in the narrow sidebar the selection otherwise squeezed the
                reference field to the width of a small box (seen in the browser, 2026-10-23). */}
            <div className="flex items-center gap-2">
              <select
                value={a.source}
                onChange={(e) =>
                  patch(i, { source: e.target.value as EmailAttachmentSource, ref: '' })
                }
                aria-label={t('actions.step.attachmentSource')}
                className={`${inputCls} min-w-0 flex-1`}
              >
                {sources.map((s) => (
                  <option key={s} value={s}>
                    {t(`actions.step.attachmentSourceLabel.${s}`)}
                  </option>
                ))}
              </select>
              <button
                type="button"
                onClick={() => onChange(value.filter((_, j) => j !== i))}
                className="shrink-0 rounded px-2 py-1 text-sm text-content-subtle hover:bg-surface-muted hover:text-red-600"
                aria-label={t('actions.step.attachmentRemove')}
                title={t('actions.step.attachmentRemove')}
              >
                ×
              </button>
            </div>
            <input
              type={a.source === 'artifact' ? 'number' : 'text'}
              value={a.ref}
              onChange={(e) => patch(i, { ref: e.target.value })}
              placeholder={
                a.source === 'artifact'
                  ? t('actions.step.artifactIndexLast')
                  : REF_PLACEHOLDER[a.source]
              }
              aria-label={t(`actions.step.attachmentRef.${a.source}`)}
              title={t(`actions.step.attachmentRef.${a.source}`)}
              className={monoCls}
            />
            <input
              type="text"
              value={a.filename}
              onChange={(e) => patch(i, { filename: e.target.value })}
              placeholder={t('actions.step.attachmentFilename')}
              aria-label={t('actions.step.attachmentFilename')}
              className={monoCls}
            />
          </div>
        ))}
        <button
          type="button"
          onClick={() =>
            onChange([...value, { source: sources[0] ?? 'var', ref: '', filename: '' }])
          }
          className="text-sm text-blue-600 hover:underline dark:text-blue-400"
        >
          {t('actions.step.attachmentAdd')}
        </button>
        <Hint>{t('actions.step.attachmentsHint')}</Hint>
      </div>
    </Field>
  );
}
