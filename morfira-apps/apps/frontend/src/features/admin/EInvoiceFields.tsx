import { useTranslation } from 'react-i18next';
import {
  E_INVOICE_FORMATS,
  E_INVOICE_VALIDATION_MODES,
  isPdfEInvoiceFormat,
} from '@morfira/zod-schemas';

import EmailAttachmentsField from './EmailAttachmentsField.js';
import FileSourceField from './FileSourceField.js';
import { Field, Hint, inputCls, monoCls } from './action-step-fields/shared.js';
import type { EditableEmailAttachment, EmailAttachmentSource } from './email-attachments.js';

/** The fields that `e_invoice` calls the same in action and workflow (ADR 0315). */
export interface EInvoiceFieldValues {
  sourceKey: string;
  format: string;
  validation: string;
  allowRules: string;
  attachments: EditableEmailAttachment[];
  invoicePdf: EditableEmailAttachment[];
  filename: string;
  resultKey: string;
}

/**
 * The `e_invoice` step in the editor — the same building block for action and workflow. Stacked like the
 * attachments, because the sidebar is narrow. The workflow wrapper only adds the target app for attachments
 * from stored files.
 *
 * With ZUGFeRD (ADR 0318) the visual part appears: a source as with an attachment. The default in the
 * action is the last export of this run — the report from the preceding `render_report` step.
 */
export default function EInvoiceFields({
  step,
  update,
  sources,
  resultRequired,
}: {
  step: EInvoiceFieldValues;
  update: (patch: Partial<EInvoiceFieldValues>) => void;
  sources: readonly EmailAttachmentSource[];
  /** In the workflow `resultKey` is mandatory — there the file travels on only via the variable. */
  resultRequired: boolean;
}) {
  const { t } = useTranslation();
  const pdfFormat = isPdfEInvoiceFormat(step.format);
  const pdf = step.invoicePdf[0];
  const setFormat = (format: string) =>
    update({
      format,
      // On switching to ZUGFeRD, suggest a source right away instead of showing an empty required field.
      ...(isPdfEInvoiceFormat(format) && !pdf
        ? {
            invoicePdf: [
              { source: sources.includes('artifact') ? 'artifact' : 'var', ref: '', filename: '' },
            ],
          }
        : {}),
    });
  return (
    <>
      <Field label={t('actions.step.eInvoiceSource')}>
        <input
          type="text"
          value={step.sourceKey}
          onChange={(e) => update({ sourceKey: e.target.value })}
          placeholder="rechnung.0.bt"
          className={monoCls}
        />
      </Field>
      <Hint>{t('actions.step.eInvoiceSourceHint')}</Hint>
      <Field label={t('actions.step.eInvoiceFormat')}>
        <select
          value={step.format}
          onChange={(e) => setFormat(e.target.value)}
          className={inputCls}
        >
          {E_INVOICE_FORMATS.map((f) => (
            <option key={f} value={f}>
              {t(`actions.step.eInvoiceFormatLabel.${f}`)}
            </option>
          ))}
        </select>
      </Field>
      {pdfFormat && (
        <>
          <FileSourceField
            label={t('actions.step.eInvoicePdf')}
            value={pdf}
            sources={sources}
            placeholders={{ var: 'bericht', resource: '${vars.datei.id}' }}
            onChange={(next) => update({ invoicePdf: [next] })}
          />
          <Hint>{t('actions.step.eInvoicePdfHint')}</Hint>
        </>
      )}
      <Field label={t('actions.step.eInvoiceValidation')}>
        <select
          value={step.validation}
          onChange={(e) => update({ validation: e.target.value })}
          className={inputCls}
        >
          {E_INVOICE_VALIDATION_MODES.map((m) => (
            <option key={m} value={m}>
              {t(`actions.step.eInvoiceValidationLabel.${m}`)}
            </option>
          ))}
        </select>
      </Field>
      <Field label={t('actions.step.eInvoiceAllowRules')}>
        <input
          type="text"
          value={step.allowRules}
          onChange={(e) => update({ allowRules: e.target.value })}
          placeholder="BR-AE-02"
          className={monoCls}
        />
      </Field>
      <Hint>{t('actions.step.eInvoiceAllowRulesHint')}</Hint>
      <EmailAttachmentsField
        value={step.attachments}
        sources={sources}
        onChange={(attachments) => update({ attachments })}
      />
      <Hint>{t('actions.step.eInvoiceAttachmentsHint')}</Hint>
      <Field label={t('actions.step.filename')}>
        <input
          type="text"
          value={step.filename}
          onChange={(e) => update({ filename: e.target.value })}
          placeholder={pdfFormat ? 'Rechnung-${vars.nummer}.pdf' : 'XRechnung-${vars.nummer}.xml'}
          className={monoCls}
        />
      </Field>
      <Field label={`${t('actions.step.eInvoiceResultKey')}${resultRequired ? ' *' : ''}`}>
        <input
          type="text"
          value={step.resultKey}
          onChange={(e) => update({ resultKey: e.target.value })}
          placeholder="erechnung"
          className={monoCls}
        />
      </Field>
      <Hint>{t('actions.step.eInvoiceResultHint')}</Hint>
    </>
  );
}
