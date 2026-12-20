import { eInvoiceSchema, type EInvoice, type EInvoiceFormat } from '@morfira/zod-schemas';

import { logger } from '../../logger.js';
import { mailFilename, type MailAttachment } from '../email-attachments.js';
import { computeTotals } from './compute.js';
import { formatTraits } from './formats.js';
import { extractEmbeddedFile, inspectVisualPdf } from './pdf.js';
import { precheck, type EInvoiceIssue } from './precheck.js';
import { toLibraryInvoice } from './to-library.js';
import { normalizeUnits, unitCodesOf, unknownUnits } from './units.js';
import { validateWithService, validatorUrl } from './validator.js';

export type { EInvoiceIssue } from './precheck.js';
export { parseValidatorReport } from './validator.js';

/**
 * Generate and check an e-invoice (ADR 0315/0316) — one path for action
 * **and** workflow; the engines only pass in data, attachments and the step's
 * settings.
 *
 * The order is the order of costs: read the contract, compute, pre-check (all in-process,
 * milliseconds), only then load the library and generate, finally ask the validation service.
 *
 * **ZUGFeRD (ADR 0318)** is the same path with a visual part: the library embeds the XML in the
 * PDF, makes it PDF/A-3 and returns the PDF. What is checked is the XML that is **in** the PDF.
 *
 * **The verdict has three values, never two:** `valid` (the validation service accepted), `released` (it
 * rejected, but only because of rules that the step explicitly releases) and `not_checked`
 * (no validation service available). Without a validation service it is never "valid" — `skipped` ≠ `ok` (E5).
 */

/** Title in the PDF (BT-3) — the library would otherwise set "Invoice …" in English. */
const TYPE_TITLES: Record<string, string> = {
  '380': 'Rechnung',
  '326': 'Teilrechnung',
  '384': 'Rechnungskorrektur',
  '386': 'Vorauszahlungsrechnung',
  '875': 'Teilrechnung',
  '876': 'Teilschlussrechnung',
  '877': 'Schlussrechnung',
};

export interface EInvoiceRequest {
  /** The contract by BT numbers, as it comes from `${vars.*}` — not yet checked. */
  data: unknown;
  format: EInvoiceFormat;
  validation: 'auto' | 'required';
  /** Rules whose violation is accepted (e.g. `BR-AE-02`). Syntax errors can never be released. */
  allowRules?: readonly string[];
  attachments?: MailAttachment[];
  /** The visual part — only for ZUGFeRD; usually the report from `render_report`. */
  pdf?: MailAttachment;
  filename?: string;
}

export interface EInvoiceFile {
  filename: string;
  mimeType: string;
  base64: string;
}

export interface EInvoiceResult {
  format: EInvoiceFormat;
  invoiceNumber: string;
  status: 'valid' | 'released' | 'not_checked';
  /** Who checked (`KoSIT Validator 1.6.3`) and with which scenario — `null` without a validation service. */
  checkedBy: string | null;
  scenario: string | null;
  totals: { net: number; tax: number; gross: number; prepaid: number; payable: number };
  issues: EInvoiceIssue[];
  /** The generated invoice as a file wrapper — the same shape that `send_email` and `save_resource` read. */
  file: EInvoiceFile;
  /** The validation report for keeping (E5); only if a validation service checked. */
  reportFile?: EInvoiceFile;
}

/** Abort with the messages in BT language — the text is what the assistant gets to read. */
export class EInvoiceError extends Error {
  constructor(
    summary: string,
    readonly issues: EInvoiceIssue[]
  ) {
    super(`e_invoice: ${summary}${issues.length ? ` — ${formatIssues(issues)}` : ''}`);
    this.name = 'EInvoiceError';
  }
}

const MAX_LISTED_ISSUES = 12;
function formatIssues(issues: EInvoiceIssue[]): string {
  const listed = issues
    .slice(0, MAX_LISTED_ISSUES)
    .map((i) => `${i.rule}${i.bt.length ? ` (${i.bt.join(', ')})` : ''}: ${i.message}`);
  const more = issues.length - listed.length;
  return listed.join('; ') + (more > 0 ? `; … ${more} more` : '');
}

type Library = typeof import('@e-invoice-eu/core');
let library: Promise<Library> | undefined;
/**
 * Load only on demand (spike V1, A7): loading costs ≈ 500 ms and ≈ 60 MB — an instance that never
 * writes an e-invoice should carry neither. A failed import is not remembered.
 */
function loadLibrary(): Promise<Library> {
  library ??= import('@e-invoice-eu/core').catch((err: unknown) => {
    library = undefined;
    throw err;
  });
  return library;
}

/** The library reports through its own logger — its chatter belongs on `debug`. */
const libraryLogger = {
  log: (message: string) => logger.debug({ lib: 'e-invoice-eu' }, message),
  warn: (message: string) => logger.warn({ lib: 'e-invoice-eu' }, message),
  error: (message: string) => logger.debug({ lib: 'e-invoice-eu' }, message),
};

/** Zod errors of the contract in BT language: the path ends at the key that is wrong. */
function contractIssues(error: import('zod').ZodError): EInvoiceIssue[] {
  return error.issues.map((issue) => {
    const keys = issue.path.filter((p): p is string => typeof p === 'string');
    const unknownKeys = issue.code === 'unrecognized_keys' ? issue.keys : [];
    const where = issue.path.join('.') || 'invoice';
    return {
      level: 'error',
      rule: 'CONTRACT',
      bt: unknownKeys.length ? unknownKeys : keys.slice(-1),
      message: unknownKeys.length
        ? `${where}: unknown key${unknownKeys.length > 1 ? 's' : ''} ${unknownKeys.join(', ')}`
        : `${where}: ${issue.message}`,
      source: 'precheck',
    };
  });
}

export async function createEInvoice(req: EInvoiceRequest): Promise<EInvoiceResult> {
  const parsed = eInvoiceSchema.safeParse(req.data);
  if (!parsed.success) {
    throw new EInvoiceError(
      'the invoice data does not match the contract',
      contractIssues(parsed.error)
    );
  }
  const inv: EInvoice = parsed.data;
  const allow = new Set(req.allowRules ?? []);
  const attachments = req.attachments ?? [];

  const traits = formatTraits(req.format);

  // Units first (ADR 0324): "Std" becomes `HUR` before pre-check and library see it.
  const unitNotes = normalizeUnits(inv);
  const totals = computeTotals(inv);
  const issues = [...unitNotes, ...precheck(inv, totals, req.format, attachments)];
  const blocking = issues.filter((i) => i.level === 'error' && !allow.has(i.rule));
  if (blocking.length) throw new EInvoiceError('the invoice is incomplete', blocking);

  if (traits.embeddedXml) {
    if (!req.pdf) {
      throw new EInvoiceError('ZUGFeRD needs a visual part', [
        {
          level: 'error',
          rule: 'MORFIRA-PDF-MISSING',
          bt: [],
          message: `format '${req.format}' embeds the invoice in a PDF — set "pdf" (e.g. the report from render_report)`,
          source: 'precheck',
        },
      ]);
    }
    // Not releasable: a PDF that cannot become PDF/A does not become one with a release either.
    const pdfIssues = await inspectVisualPdf(req.pdf.content, req.pdf.filename);
    if (pdfIssues.length)
      throw new EInvoiceError('the visual part cannot become PDF/A-3', pdfIssues);
  } else if (req.pdf) {
    issues.push({
      level: 'warning',
      rule: 'MORFIRA-PDF-IGNORED',
      bt: [],
      message: `format '${req.format}' is XML only — the visual part '${req.pdf.filename}' is not used`,
      source: 'precheck',
    });
  }

  // Attachments are always in the XML as BG-24 — whoever reads only the XML has them. In ZUGFeRD the
  // library additionally attaches them as a file to the PDF (`Supplement`), so that a PDF viewer
  // shows them too. The library does **not** write them into the XML there (3.4.0, measured 2026-10-24).
  const mapped = toLibraryInvoice(inv, totals, req.format, attachments);
  issues.push(...mapped.issues);

  const lib = await loadLibrary();
  // What is neither a code nor a known spelling fails here with rule and BT — not only in the
  // library, whose message looked like a platform error (ADR 0324).
  const badUnits = unknownUnits(inv, unitCodesOf(lib));
  if (badUnits.length) throw new EInvoiceError('unknown unit of measure', badUnits);
  const { InvoiceService } = lib;
  let xml: string;
  let pdf: Uint8Array | undefined;
  try {
    const out = await new InvoiceService(libraryLogger).generate(mapped.invoice, {
      format: traits.library,
      lang: 'de-de',
      noWarnings: true,
      ...(mapped.postProcessor ? { postProcessor: mapped.postProcessor } : {}),
      ...(traits.embeddedXml && req.pdf
        ? {
            pdf: {
              buffer: req.pdf.content,
              filename: req.pdf.filename,
              mimetype: 'application/pdf',
            },
            attachments: attachments.map((a) => ({
              buffer: a.content,
              filename: a.filename,
              mimetype: a.contentType,
            })),
            customMetadata: {
              title: `${TYPE_TITLES[inv['BT-3']] ?? 'Rechnung'} ${inv['BT-1']}`,
            },
          }
        : {}),
    });
    if (traits.embeddedXml) {
      if (typeof out === 'string') throw new Error('the library returned XML for a PDF format');
      pdf = out;
      const embedded = await extractEmbeddedFile(out, traits.embeddedXml);
      if (!embedded) throw new Error(`the PDF carries no ${traits.embeddedXml}`);
      xml = embedded.toString('utf8');
    } else {
      if (typeof out !== 'string')
        throw new Error('the library returned a binary for an XML format');
      xml = out;
    }
  } catch (err) {
    // Should not happen: contract, pre-check and unit check catch what the library
    // rejects. If it does happen, it can be due to the data or the mapping — the message says
    // both, instead of reporting to the app a platform error that it could fix itself
    // (test bench R1, run 396: invalid unit as "internal mapping error", ADR 0324).
    const detail = (err as { errors?: Array<{ instancePath?: string; message?: string }> }).errors;
    const message = detail?.length
      ? detail.map((d) => `${d.instancePath ?? ''} ${d.message ?? ''}`.trim()).join('; ')
      : String((err as Error)?.message ?? err);
    logger.error(
      { err: message, format: req.format },
      'e_invoice: library rejected the mapped invoice'
    );
    throw new EInvoiceError(
      'the invoice library rejected the data (check the named field; if it looks right, please report)',
      [
        {
          level: 'error',
          rule: 'LIBRARY',
          bt: [],
          message: message.slice(0, 500),
          source: 'generator',
        },
      ]
    );
  }

  const filename = mailFilename(req.filename ?? `${inv['BT-1']}.${pdf ? 'pdf' : 'xml'}`);
  const file: EInvoiceFile = pdf
    ? { filename, mimeType: 'application/pdf', base64: Buffer.from(pdf).toString('base64') }
    : {
        filename,
        mimeType: 'application/xml',
        base64: Buffer.from(xml, 'utf8').toString('base64'),
      };
  const base = {
    format: req.format,
    invoiceNumber: inv['BT-1'],
    totals: {
      net: totals.taxExclusive,
      tax: totals.tax,
      gross: totals.taxInclusive,
      prepaid: totals.prepaid,
      payable: totals.payable,
    },
    file,
  };

  const url = validatorUrl();
  if (!url) {
    if (req.validation === 'required') {
      throw new EInvoiceError(
        'no validator is set up (EINVOICE_VALIDATOR_URL) and validation is required',
        []
      );
    }
    issues.push(
      notChecked('MORFIRA-NOT-CHECKED', 'no validator is set up — the invoice was not checked')
    );
    return { ...base, status: 'not_checked', checkedBy: null, scenario: null, issues };
  }

  let checked;
  try {
    checked = await validateWithService(url, xml);
  } catch (err) {
    const reason = String((err as Error)?.message ?? err);
    logger.warn({ err: reason }, 'e_invoice: validator unavailable');
    if (req.validation === 'required')
      throw new EInvoiceError(`validator unavailable: ${reason}`, []);
    issues.push(
      notChecked(
        'MORFIRA-VALIDATOR-UNAVAILABLE',
        `validator unavailable (${reason}) — the invoice was not checked`
      )
    );
    return { ...base, status: 'not_checked', checkedBy: null, scenario: null, issues };
  }

  issues.push(...checked.issues);
  const reportFile: EInvoiceFile = {
    filename: filename.replace(/\.(xml|pdf)$/i, '') + '.pruefbericht.xml',
    mimeType: 'application/xml',
    base64: Buffer.from(checked.reportXml, 'utf8').toString('base64'),
  };
  const checkedBy = checked.engine;

  if (!checked.accepted) {
    if (!checked.scenario) {
      throw new EInvoiceError(
        'the validator found no matching scenario for this format',
        checked.issues
      );
    }
    const stillBlocking = checked.issues.filter(
      (i) => i.level === 'error' && (i.rule === 'XSD' || !allow.has(i.rule))
    );
    // Rejected without a single error message would be a contradiction — then the rejection stands.
    if (stillBlocking.length || !checked.issues.some((i) => i.level === 'error')) {
      throw new EInvoiceError(
        'the validator rejected the invoice',
        stillBlocking.length ? stillBlocking : checked.issues
      );
    }
    return {
      ...base,
      status: 'released',
      checkedBy,
      scenario: checked.scenario,
      issues,
      reportFile,
    };
  }
  return { ...base, status: 'valid', checkedBy, scenario: checked.scenario, issues, reportFile };
}

function notChecked(rule: string, message: string): EInvoiceIssue {
  return { level: 'warning', rule, bt: [], message, source: 'validator' };
}
