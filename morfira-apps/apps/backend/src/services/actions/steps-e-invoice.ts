import { resolveTokens } from '@morfira/token-resolver';

import { resolveEmailAttachments } from '../email-attachments.js';
import { createEInvoice } from '../e-invoice/index.js';
import { receiveEInvoice, type ReceiveResult } from '../e-invoice/receive.js';
import { invoiceDataFromVars } from '../e-invoice/source.js';
import { loadResourceBytes } from '../resource-storage.js';
import { registerStep } from './registry.js';
import type { EInvoiceReadStep, EInvoiceStep } from './step-types.js';

/**
 * `e_invoice` in the action (ADR 0315). The invoice becomes a **download artifact** like the report
 * from `render_report`: the "E-Rechnung" (e-invoice) button delivers the file, `save_resource` stores it,
 * `send_email` attaches it. Verdict, messages and validation report go to `resultKey`.
 *
 * With ZUGFeRD (ADR 0318) the invoice **replaces** the export that was its visual part (`pdf` with
 * `source: "artifact"`): it stands in the same place, `artifactIndex` of later steps stays valid.
 *
 * Also in a test run it is generated and checked — the step writes nothing, and the messages are
 * exactly what a test run is meant to show.
 */
registerStep<EInvoiceStep>('e_invoice', async (step, ctx) => {
  ctx.context.vars = ctx.vars;
  const resolve = (template: string): string => resolveTokens(template, ctx.context, ctx.isAdmin);
  const sources = {
    vars: ctx.vars,
    resolve,
    artifacts: ctx.artifacts,
    loadResource: (id: number) => loadResourceBytes(ctx.client, ctx.context.app.APP_ID, id),
    step: 'e_invoice',
  };
  const attachments = await resolveEmailAttachments(step.attachments ?? [], sources);
  const [pdf] = step.pdf ? await resolveEmailAttachments([step.pdf], sources) : [];

  const result = await createEInvoice({
    data: invoiceDataFromVars(ctx.vars, step.sourceKey),
    format: step.format,
    validation: step.validation,
    ...(step.allowRules ? { allowRules: step.allowRules } : {}),
    attachments,
    ...(pdf ? { pdf } : {}),
    ...(step.filename ? { filename: resolve(step.filename) } : {}),
  });

  // The report that became the visual part is now the invoice (ADR 0318) — otherwise the run would offer
  // two PDFs, and the one without XML would be the one that gets sent by mistake.
  const consumed =
    step.pdf?.source === 'artifact' && result.file.mimeType === 'application/pdf'
      ? (step.pdf.artifactIndex ?? ctx.artifacts.length - 1)
      : -1;
  if (consumed >= 0 && consumed < ctx.artifacts.length) ctx.artifacts[consumed] = result.file;
  else ctx.artifacts.push(result.file);
  // `resultKey` gets the whole result, the log the same short form as in the workflow — file
  // and validation report would otherwise appear there a second time.
  return {
    output: {
      status: result.status,
      invoiceNumber: result.invoiceNumber,
      filename: result.file.filename,
      issues: result.issues.length,
    },
    value: result,
  };
});

/** Short form for the run log — invoice, attachments and view stand only under `resultKey`. */
export function receiveSummary(r: ReceiveResult): Record<string, unknown> {
  return r.kind === 'none'
    ? { kind: r.kind, reason: r.reason, filename: r.filename }
    : {
        kind: r.kind,
        status: r.status,
        invoiceNumber: r.invoiceNumber,
        seller: r.seller,
        payable: r.payable,
        currency: r.currency,
        issues: r.issues.length,
      };
}

/**
 * `e_invoice_read` in the action (ADR 0319): the file comes via the same sources as an attachment.
 * The view (`render`) becomes a download artifact like a report; everything else goes to
 * `resultKey`. No e-invoice is not an error — `kind: "none"` lets the flow continue to OCR.
 */
registerStep<EInvoiceReadStep>('e_invoice_read', async (step, ctx) => {
  ctx.context.vars = ctx.vars;
  const resolve = (template: string): string => resolveTokens(template, ctx.context, ctx.isAdmin);
  const [file] = await resolveEmailAttachments([step.file], {
    vars: ctx.vars,
    resolve,
    artifacts: ctx.artifacts,
    loadResource: (id) => loadResourceBytes(ctx.client, ctx.context.app.APP_ID, id),
    step: 'e_invoice_read',
  });
  const result = await receiveEInvoice({
    file: file!,
    validation: step.validation,
    ...(step.render ? { render: true } : {}),
    ...(file!.sha256 !== undefined ? { storedSha256: file!.sha256 } : {}),
  });
  if (result.kind === 'e-invoice' && result.view) ctx.artifacts.push(result.view);
  return { output: receiveSummary(result), value: result };
});
