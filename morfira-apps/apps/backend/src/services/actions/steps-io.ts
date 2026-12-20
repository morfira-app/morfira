import { readFile } from 'node:fs/promises';
import { kiVermerkFuerAktion, mitKiVermerk } from '../ai/ki-vermerk.js';
import fontkit from '@pdf-lib/fontkit';
import ExcelJS from 'exceljs';
import { PDFDocument } from 'pdf-lib';
import { resolveTokens } from '@morfira/token-resolver';

import { emailBodyEncoding, sendEmail } from '../email.js';
import { resolveEmailAttachments } from '../email-attachments.js';
import { loadResourceBytes } from '../resource-storage.js';
import { reportFontPath } from '../report-fonts.js';
import { xlsxRow } from '../xlsx-export.js';
import { HTTP_RETRY_WAIT_BUDGET_MS, runHttpStep } from '../http-step.js';
import { runConnectorCall } from '../connector-call.js';
// Re-export for the callers that have so far obtained them from here (form bodies, tests).
export { resolveJsonTokens } from '../json-tokens.js';
import { registerStep } from './registry.js';
import { rowsFromVars } from './transform-ops.js';
import type { StepContext } from './types.js';
import type {
  ConnectorCallStep,
  ExcelExportStep,
  HttpRequestStep,
  PdfExportStep,
  SendEmailStep,
} from './step-types.js';

/** This many characters of the mail text are shown by the test run (ADR 0566, E24). */
export const MAILTEXT_VORSCHAU = 2000;

/**
 * Export/I-O step handlers (phase 17). Deliberately **not** special systems, but action step types
 * on top of the phase 8 registry: `http_request`, `send_email`, `excel_export`, `pdf_export`. Export steps
 * store their result as an artifact (`ctx.artifacts`); the engine returns it in the run response,
 * the button bridges it to a browser download. `send_email` is env-gated (SMTP_*).
 */

/** Resolve action vars into the token tree before a step so `${vars.*}` is current. */
function syncVars(ctx: StepContext): void {
  ctx.context.vars = ctx.vars;
}

function readRows(ctx: StepContext, sourceKey: string): Record<string, unknown>[] {
  return rowsFromVars(ctx.vars, sourceKey, 'export');
}

// ── http_request ───────────────────────────────────────────────────────────────
// The sending itself lives in `services/http-step.ts` — the workflow step uses the same implementation.
// Two copies were previously not the same capability (see there).
registerStep<HttpRequestStep>('http_request', async (step, ctx) => {
  syncVars(ctx);
  const output = await runHttpStep(step, {
    context: ctx.context,
    isAdmin: ctx.isAdmin,
    appId: ctx.context.app.APP_ID,
    signal: ctx.signal,
    dryRun: ctx.dryRun,
    // An action holds a transaction open — `Retry-After` is waited for only briefly (ADR 0436).
    retryWaitBudgetMs: HTTP_RETRY_WAIT_BUDGET_MS.action,
  });
  return { output };
});

// ── connector_call ─────────────────────────────────────────────────────────────
// A named operation of an HTTP connector (ADR 0440) — built in `connector-call.ts`, sent
// through the same sending as `http_request`. The value for `resultKey` is the rows or the body.
registerStep<ConnectorCallStep>('connector_call', async (step, ctx) => {
  syncVars(ctx);
  return runConnectorCall(step, {
    context: ctx.context,
    isAdmin: ctx.isAdmin,
    appId: ctx.context.app.APP_ID,
    signal: ctx.signal,
    dryRun: ctx.dryRun,
    retryWaitBudgetMs: HTTP_RETRY_WAIT_BUDGET_MS.action,
  });
});

// ── send_email ───────────────────────────────────────────────────────────────
/** The message ID of a test run — valid in form, unmistakable in content. */
export const DRY_RUN_MESSAGE_ID = '<probelauf@morfira.invalid>';

registerStep<SendEmailStep>('send_email', async (step, ctx) => {
  syncVars(ctx);
  const resolve = (template: string): string => resolveTokens(template, ctx.context, ctx.isAdmin);
  const to = resolve(step.to);
  const subject = resolve(step.subject);
  const content = resolveTokens(step.body, ctx.context, ctx.isAdmin, emailBodyEncoding(step));
  // Attachments are read in a test run too: a missing PDF is exactly what it is meant to show.
  const attachments = await resolveEmailAttachments(step.attachments ?? [], {
    vars: ctx.vars,
    resolve,
    artifacts: ctx.artifacts,
    loadResource: (id) => loadResourceBytes(ctx.client, ctx.context.app.APP_ID, id),
  });
  const names = attachments.map((a) => a.filename);
  // An AI had a hand in this mail (ADR 0618): an assistant runs the action, or the action — or one
  // that called it — contains an AI step. The recipient reads that at the end of the message.
  const text = (await kiVermerkFuerAktion(ctx.invokeStack))
    ? mitKiVermerk(content, step.html === true)
    : content;

  // The test run does not send, but delivers a proof in the same shape as the real
  // send (ADR 0325): the next step usually writes it to the record (`versendet_am`
  // ← `${vars.versand.sentAt}`). Without it an empty placeholder remained there, and the test run
  // failed with "invalid datetime" where the real run would have succeeded (test bench R1, run 398).
  // The `messageId` is recognizably not a real one.
  if (ctx.dryRun) {
    return {
      output: {
        would: 'send_email',
        messageId: DRY_RUN_MESSAGE_ID,
        to,
        subject,
        sentAt: new Date().toISOString(),
        attachments: names,
        // The text the human sees before approving (ADR 0566, E24) — truncated. Without the note:
        // the preview is the part the author wrote; `kiVermerk` says that one will follow.
        body:
          content.length > MAILTEXT_VORSCHAU ? `${content.slice(0, MAILTEXT_VORSCHAU)}…` : content,
        ...(text !== content ? { kiVermerk: true } : {}),
      },
    };
  }

  const info = await sendEmail({
    to,
    subject,
    body: text,
    ...(step.html ? { html: true } : {}),
    ...(attachments.length > 0 ? { attachments } : {}),
  });
  // Send proof (ADR 0313): who, when, what — for filing on the record. Small enough to also
  // be the log line.
  const receipt = {
    messageId: info.messageId,
    to,
    sentAt: new Date().toISOString(),
    attachments: names,
  };
  return { output: receipt };
});

// ── excel_export ───────────────────────────────────────────────────────────────
registerStep<ExcelExportStep>('excel_export', async (step, ctx) => {
  syncVars(ctx);
  const rows = readRows(ctx, step.sourceKey);
  // Exports take effect in a test run too (ADR 0322) — they write nothing, a later attachment needs them.
  const wb = new ExcelJS.Workbook();
  const ws = wb.addWorksheet(step.sheetName ?? 'Sheet1');
  const columns = rows.length > 0 ? Object.keys(rows[0]!) : [];
  if (columns.length > 0) {
    ws.columns = columns.map((c) => ({ header: c, key: c }));
    // Only primitives into the leaf (ADR 0173): the rows are run variables, often a foreign response.
    for (const r of rows) ws.addRow(xlsxRow(r));
  }
  const buf = await wb.xlsx.writeBuffer();
  ctx.artifacts.push({
    filename: resolveTokens(step.filename, ctx.context, ctx.isAdmin),
    mimeType: 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet',
    base64: Buffer.from(buf as unknown as ArrayBuffer).toString('base64'),
  });
  return { output: { rows: rows.length } };
});

// ── pdf_export ───────────────────────────────────────────────────────────────
/**
 * The embedded font of the table PDF (ADR 0314): Liberation Sans 2.1.5 (SIL OFL 1.1, license
 * next to the file). Until 2026-10 the step wrote with the standard font Helvetica, and a
 * replacement turned every character above U+00FF into "?" — **including the € sign**, plus "ł", "ş", "Ő" in
 * customer and employee names. Liberation Sans has the advance widths of Helvetica, so the look of the
 * table stays as it was. Only what the document needs is embedded (`subset`).
 *
 * The step shares the file with the report (ADR 0318): it lives in the package
 * `@morfira/report-renderer` under `fonts/`.
 */
let exportFont: Promise<Buffer> | null = null;

function loadExportFont(): Promise<Buffer> {
  exportFont ??= readFile(reportFontPath('regular')).catch((err: unknown) => {
    exportFont = null; // try again on the next run instead of holding on to the error
    throw err;
  });
  return exportFont;
}

/** At most this many characters per line — counted by characters, not by UTF-16 units. */
const MAX_LINE_CHARS = 120;

registerStep<PdfExportStep>('pdf_export', async (step, ctx) => {
  syncVars(ctx);
  const rows = readRows(ctx, step.sourceKey);
  // Exports take effect in a test run too (ADR 0322) — they write nothing, a later attachment needs them.
  const doc = await PDFDocument.create();
  doc.registerFontkit(fontkit);
  const font = await doc.embedFont(await loadExportFont(), { subset: true });
  const margin = 40;
  const lineH = 16;
  let page = doc.addPage();
  let y = page.getSize().height - margin;

  const draw = (text: string, size = 10): void => {
    if (y < margin) {
      page = doc.addPage();
      y = page.getSize().height - margin;
    }
    page.drawText(Array.from(text).slice(0, MAX_LINE_CHARS).join(''), { x: margin, y, size, font });
    y -= lineH;
  };

  if (step.title) {
    draw(resolveTokens(step.title, ctx.context, ctx.isAdmin), 16);
    y -= 6;
  }
  const columns = rows.length > 0 ? Object.keys(rows[0]!) : [];
  if (columns.length > 0) {
    draw(columns.join(' | '));
    for (const r of rows) draw(columns.map((c) => String(r[c] ?? '')).join(' | '));
  }

  const bytes = await doc.save();
  ctx.artifacts.push({
    filename: resolveTokens(step.filename, ctx.context, ctx.isAdmin),
    mimeType: 'application/pdf',
    base64: Buffer.from(bytes).toString('base64'),
  });
  return { output: { rows: rows.length } };
});
