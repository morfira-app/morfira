import EInvoiceReadFields from '../EInvoiceReadFields.js';
import type { ActionStepFieldsProps } from './shared.js';

/** In the action the invoice can also be an export of this run (rare, but possible). */
const ACTION_SOURCES = ['resource', 'var', 'artifact'] as const;

/** Fields of the `e_invoice_read` action step (ADR 0319); the content is shared with the workflow. */
export default function EInvoiceReadActionFields({ step, update }: ActionStepFieldsProps) {
  return (
    <EInvoiceReadFields
      step={step}
      update={update}
      sources={ACTION_SOURCES}
      resultRequired={false}
    />
  );
}
