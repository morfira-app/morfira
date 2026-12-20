import { createHash } from 'node:crypto';

import { logger } from '../../logger.js';
import type { MailAttachment } from '../email-attachments.js';
import type { EInvoiceFile } from './index.js';
import type { EInvoiceIssue } from './precheck.js';
import type { BtObject } from './read/bt.js';
import { readEInvoiceFile } from './read/index.js';
import { renderEInvoiceView } from './read/view.js';
import { validateWithService, validatorUrl } from './validator.js';

/**
 * Receive an incoming e-invoice (ADR 0319) — one path for action **and**
 * workflow, like `createEInvoice` when issuing.
 *
 * - **No e-invoice is not an error.** A scan or a PDF without XML yields `kind: "none"` with a
 *   reason; the flow continues to OCR/vision (first read, then guess).
 * - **The validation service's verdict is a finding, not an abort.** A rejected invoice must
 *   still be read — whoever rejects it needs its content. Hence `invalid` instead of an error;
 *   it only aborts with `validation: "required"` if no validation service is available.
 * - **The original stays the original.** The step does not change the file; it names its checksum
 *   and compares it with the one stored on filing — if it deviates, that is an error hint.
 */

export interface ReceiveRequest {
  file: MailAttachment;
  validation: 'auto' | 'required' | 'off';
  render?: boolean;
  /** Checksum stored on filing (only for a resource; older ones have none). */
  storedSha256?: string | null;
}

export type ReceiveResult =
  | {
      kind: 'none';
      reason: string;
      container: 'xml' | 'pdf' | 'other';
      filename: string;
      sha256: string;
      issues: EInvoiceIssue[];
    }
  | {
      kind: 'e-invoice';
      syntax: 'cii' | 'ubl';
      documentType: 'invoice' | 'credit-note';
      container: 'xml' | 'pdf';
      embeddedName?: string;
      standard: string;
      /** The most important thing first, so that a condition in the flow need not dig into `invoice`. */
      invoiceNumber: string;
      seller: string;
      currency: string;
      payable: number | null;
      dueDate: string | null;
      invoice: BtObject;
      /** Embedded attachments (BT-125) as file wrappers — `save_resource` files them. */
      attachments: EInvoiceFile[];
      status: 'valid' | 'invalid' | 'not_checked';
      checkedBy: string | null;
      scenario: string | null;
      issues: EInvoiceIssue[];
      unread: string[];
      filename: string;
      sha256: string;
      xmlSha256: string;
      reportFile?: EInvoiceFile;
      /** The readable view as PDF — only with `render`. */
      view?: EInvoiceFile;
    };

const sha256 = (b: Buffer) => createHash('sha256').update(b).digest('hex');
const str = (v: unknown) => (typeof v === 'string' ? v : typeof v === 'number' ? String(v) : '');

function checksumIssues(actual: string, stored: string | null | undefined): EInvoiceIssue[] {
  if (!stored || stored === actual) return [];
  return [
    {
      level: 'error',
      rule: 'MORFIRA-READ-CHECKSUM',
      bt: [],
      message: `the stored file has changed since it was saved (SHA-256 ${stored.slice(0, 12)}… → ${actual.slice(0, 12)}…)`,
      source: 'reader',
    },
  ];
}

export async function receiveEInvoice(req: ReceiveRequest): Promise<ReceiveResult> {
  const bytes = req.file.content;
  const fileSha = sha256(bytes);
  const baseIssues = checksumIssues(fileSha, req.storedSha256);
  const read = await readEInvoiceFile(bytes);
  if (read.kind === 'none') {
    return {
      kind: 'none',
      reason: read.reason,
      container: read.container,
      filename: req.file.filename,
      sha256: fileSha,
      issues: baseIssues,
    };
  }

  const issues: EInvoiceIssue[] = [...baseIssues, ...read.issues];
  let status: 'valid' | 'invalid' | 'not_checked' = 'not_checked';
  let checkedBy: string | null = null;
  let scenario: string | null = null;
  let reportFile: EInvoiceFile | undefined;

  if (req.validation !== 'off') {
    const url = validatorUrl();
    if (!url) {
      if (req.validation === 'required') {
        throw new Error(
          'e_invoice_read: no validator is set up (EINVOICE_VALIDATOR_URL) and validation is required'
        );
      }
      issues.push({
        level: 'warning',
        rule: 'MORFIRA-NOT-CHECKED',
        bt: [],
        message: 'no validator is set up — the invoice was not checked',
        source: 'validator',
      });
    } else {
      try {
        const checked = await validateWithService(url, read.xml);
        issues.push(...checked.issues);
        checkedBy = checked.engine;
        scenario = checked.scenario;
        reportFile = {
          filename: `${req.file.filename.replace(/\.(xml|pdf)$/i, '')}.pruefbericht.xml`,
          mimeType: 'application/xml',
          base64: Buffer.from(checked.reportXml, 'utf8').toString('base64'),
        };
        if (!checked.scenario) {
          // No scenario: e.g. Factur-X EXTENDED or UBL without an EN 16931 identifier — nothing was checked.
          issues.push({
            level: 'warning',
            rule: 'MORFIRA-NO-SCENARIO',
            bt: ['BT-24'],
            message: `the validator has no rules for this specification (${str(read.invoice['BT-24']) || 'none given'}) — not checked`,
            source: 'validator',
          });
        } else {
          status = checked.accepted ? 'valid' : 'invalid';
        }
      } catch (err) {
        const reason = String((err as Error)?.message ?? err);
        logger.warn({ err: reason }, 'e_invoice_read: validator unavailable');
        if (req.validation === 'required') {
          throw new Error(`e_invoice_read: validator unavailable: ${reason}`, { cause: err });
        }
        issues.push({
          level: 'warning',
          rule: 'MORFIRA-VALIDATOR-UNAVAILABLE',
          bt: [],
          message: `validator unavailable (${reason}) — the invoice was not checked`,
          source: 'validator',
        });
      }
    }
  }

  const inv = read.invoice;
  const result: ReceiveResult = {
    kind: 'e-invoice',
    syntax: read.syntax,
    documentType: read.documentType,
    container: read.container,
    ...(read.embeddedName ? { embeddedName: read.embeddedName } : {}),
    standard: read.standard,
    invoiceNumber: str(inv['BT-1']),
    seller: str(inv['BT-27']),
    currency: str(inv['BT-5']),
    payable: typeof inv['BT-115'] === 'number' ? inv['BT-115'] : null,
    dueDate: str(inv['BT-9']) || null,
    invoice: inv,
    attachments: read.attachments.map((a) => ({
      filename: a.filename,
      mimeType: a.mimeType,
      base64: a.base64,
    })),
    status,
    checkedBy,
    scenario,
    issues,
    unread: read.unread,
    filename: req.file.filename,
    sha256: fileSha,
    xmlSha256: read.xmlSha256,
    ...(reportFile ? { reportFile } : {}),
  };
  if (req.render) {
    const pdf = await renderEInvoiceView({
      invoice: inv,
      syntax: read.syntax,
      standard: read.standard,
      container: read.container,
      filename: req.file.filename,
      sha256: fileSha,
      status: { valid: 'gültig', invalid: 'abgelehnt', not_checked: 'nicht geprüft' }[status],
    });
    result.view = {
      filename: `${req.file.filename.replace(/\.(xml|pdf)$/i, '')}.ansicht.pdf`,
      mimeType: 'application/pdf',
      base64: pdf.toString('base64'),
    };
  }
  return result;
}
