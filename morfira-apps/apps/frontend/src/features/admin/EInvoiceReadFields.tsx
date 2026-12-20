import { useTranslation } from 'react-i18next';
import { E_INVOICE_READ_VALIDATION_MODES } from '@morfira/zod-schemas';

import FileSourceField from './FileSourceField.js';
import { Field, Hint, inputCls, monoCls } from './action-step-fields/shared.js';
import type { EditableEmailAttachment, EmailAttachmentSource } from './email-attachments.js';

/** The fields that `e_invoice_read` calls the same in action and workflow (ADR 0319). */
export interface EInvoiceReadFieldValues {
  readFile: EditableEmailAttachment[];
  validation: string;
  renderView: boolean;
  resultKey: string;
}

/**
 * The `e_invoice_read` step in the editor — the same building block for action and workflow: which file,
 * whether the validation service is asked, whether a readable view is produced and where the result goes.
 */
export default function EInvoiceReadFields({
  step,
  update,
  sources,
  resultRequired,
}: {
  step: EInvoiceReadFieldValues;
  update: (patch: Partial<EInvoiceReadFieldValues>) => void;
  sources: readonly EmailAttachmentSource[];
  resultRequired: boolean;
}) {
  const { t } = useTranslation();
  return (
    <>
      <FileSourceField
        label={t('actions.step.eInvoiceReadFile')}
        value={step.readFile[0]}
        sources={sources}
        placeholders={{ resource: '${vars.resourceId}', var: 'datei' }}
        onChange={(next) => update({ readFile: [next] })}
      />
      <Hint>{t('actions.step.eInvoiceReadFileHint')}</Hint>
      <Field label={t('actions.step.eInvoiceValidation')}>
        <select
          value={step.validation}
          onChange={(e) => update({ validation: e.target.value })}
          className={inputCls}
        >
          {E_INVOICE_READ_VALIDATION_MODES.map((m) => (
            <option key={m} value={m}>
              {t(`actions.step.eInvoiceReadValidationLabel.${m}`)}
            </option>
          ))}
        </select>
      </Field>
      <label className="flex items-center gap-2 text-sm text-content">
        <input
          type="checkbox"
          checked={step.renderView}
          onChange={(e) => update({ renderView: e.target.checked })}
        />
        {t('actions.step.eInvoiceReadRender')}
      </label>
      <Field label={`${t('actions.step.eInvoiceResultKey')}${resultRequired ? ' *' : ''}`}>
        <input
          type="text"
          value={step.resultKey}
          onChange={(e) => update({ resultKey: e.target.value })}
          placeholder="eingang"
          className={monoCls}
        />
      </Field>
      <Hint>{t('actions.step.eInvoiceReadResultHint')}</Hint>
    </>
  );
}
