import EInvoiceFields from '../EInvoiceFields.js';
import type { ActionStepFieldsProps } from './shared.js';

/** In the action there is also the export of this run as an attachment (e.g. the bill of quantities). */
const ACTION_SOURCES = ['resource', 'var', 'artifact'] as const;

/** Fields of the `e_invoice` action step (ADR 0315); the content is shared with the workflow. */
export default function EInvoiceActionFields({ step, update }: ActionStepFieldsProps) {
  return (
    <EInvoiceFields step={step} update={update} sources={ACTION_SOURCES} resultRequired={false} />
  );
}
