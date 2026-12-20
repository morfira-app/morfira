import { createHash } from 'node:crypto';
import { PDFDocument } from 'pdf-lib';

import type { EInvoiceIssue } from '../precheck.js';
import { embeddedFiles } from '../pdf.js';
import type { BtObject } from './bt.js';
import { readCii } from './cii.js';
import { readUbl } from './ubl.js';
import { parseXml, XmlReadError, XReader } from './xml.js';

/**
 * Read an incoming e-invoice (ADR 0319) — **before** OCR and vision:
 * 1. plain XML (CII or UBL) → BT keys;
 * 2. PDF with an embedded invoice (`factur-x.xml`, `xrechnung.xml`, `zugferd-invoice.xml`) → the XML
 *    from it, then as 1.;
 * 3. otherwise "not an e-invoice" — with a reason, so that the flow continues to OCR/vision.
 *
 * What is read is what the invoice **says**, not computed: totals and tax come from the file.
 * Whether they fit together the reader still checks (the same rules as KoSIT, BR-CO-*) and
 * reports deviations — an invoice whose amount due does not match the lines should stand out
 * before it is paid.
 */

const CII_NS = 'urn:un:unece:uncefact:data:standard:CrossIndustryInvoice:100';
const UBL_INVOICE_NS = 'urn:oasis:names:specification:ubl:schema:xsd:Invoice-2';
const UBL_CREDIT_NS = 'urn:oasis:names:specification:ubl:schema:xsd:CreditNote-2';
const ZUGFERD1_NS = 'urn:ferd:CrossIndustryDocument:invoice:1p0';

/** Credit note codes of EN 16931 (UNTDID 1001, subset "credit note"). */
const CREDIT_NOTE_CODES = new Set([
  '81',
  '83',
  '261',
  '262',
  '296',
  '308',
  '381',
  '396',
  '420',
  '458',
  '532',
]);

/** Names of the embedded invoice — ZUGFeRD 2/Factur-X, the XRechnung variant, ZUGFeRD 2.0/1.0. */
const EMBEDDED_NAMES = ['factur-x.xml', 'xrechnung.xml', 'zugferd-invoice.xml'];

export interface ReadAttachment {
  /** Identifier from BG-24 (BT-122). */
  id: string;
  filename: string;
  mimeType: string;
  base64: string;
}

export type ReadOutcome =
  | {
      kind: 'e-invoice';
      syntax: 'cii' | 'ubl';
      documentType: 'invoice' | 'credit-note';
      /** Where the XML came from: the file itself or embedded in a PDF. */
      container: 'xml' | 'pdf';
      /** Name of the embedded XML (PDF only). */
      embeddedName?: string;
      /** Specification (BT-24) in short form: XRechnung, EN 16931 or a Factur-X profile. */
      standard: string;
      invoice: BtObject;
      attachments: ReadAttachment[];
      issues: EInvoiceIssue[];
      /** Elements with content that the reader does not know — paths, at most 50. */
      unread: string[];
      /** SHA-256 of the read XML (for PDF: the embedded one). */
      xmlSha256: string;
      xml: string;
    }
  | { kind: 'none'; reason: string; container: 'xml' | 'pdf' | 'other' };

const sha256 = (b: Buffer) => createHash('sha256').update(b).digest('hex');

function isPdf(bytes: Buffer): boolean {
  return bytes.subarray(0, 1024).includes('%PDF-');
}

function standardOf(bt24: unknown): string {
  const id = typeof bt24 === 'string' ? bt24 : '';
  if (/xrechnung/i.test(id)) return 'XRechnung';
  const fx = /factur-x\.eu:1p0:(\w+)/i.exec(id) ?? /zugferd\.de:2p\d:(\w+)/i.exec(id);
  if (fx) return `Factur-X ${fx[1]!.toUpperCase()}`;
  if (id.startsWith('urn:cen.eu:en16931:2017')) return 'EN 16931';
  return id || 'unbekannt';
}

/** Rounding to the cent for the comparison — the rules of EN 16931 compare to two places. */
const cent = (n: number) => Math.round(n * 100) / 100;
const num = (v: unknown): number | undefined => (typeof v === 'number' ? v : undefined);

/** BR-CO-10/13/14/15/16: do the totals fit the lines and each other? */
export function arithmeticIssues(inv: BtObject): EInvoiceIssue[] {
  const issues: EInvoiceIssue[] = [];
  const check = (
    rule: string,
    bt: string[],
    expected: number | undefined,
    actual: number | undefined,
    what: string
  ) => {
    if (expected === undefined || actual === undefined) return;
    if (Math.abs(cent(expected) - cent(actual)) > 0.005) {
      issues.push({
        level: 'warning',
        rule,
        bt,
        message: `${what}: the invoice states ${actual.toFixed(2)}, the figures add up to ${cent(expected).toFixed(2)}`,
        source: 'reader',
      });
    }
  };
  const lines = (inv['BG-25'] as BtObject[] | undefined) ?? [];
  const sum = (list: BtObject[] | undefined, key: string) =>
    (list ?? []).reduce((acc, x) => acc + (num(x[key]) ?? 0), 0);
  const bt106 = num(inv['BT-106']);
  check(
    'BR-CO-10',
    ['BT-106', 'BT-131'],
    sum(lines, 'BT-131'),
    bt106,
    'sum of line net amounts (BT-106)'
  );
  const allowances = sum(inv['BG-20'] as BtObject[] | undefined, 'BT-92');
  const charges = sum(inv['BG-21'] as BtObject[] | undefined, 'BT-99');
  const bt109 = num(inv['BT-109']);
  if (bt106 !== undefined) {
    check(
      'BR-CO-13',
      ['BT-109', 'BT-106', 'BT-107', 'BT-108'],
      bt106 - allowances + charges,
      bt109,
      'total without VAT (BT-109)'
    );
  }
  const bt110 = num(inv['BT-110']);
  check(
    'BR-CO-14',
    ['BT-110', 'BT-117'],
    sum(inv['BG-23'] as BtObject[] | undefined, 'BT-117'),
    bt110,
    'total VAT (BT-110)'
  );
  const bt112 = num(inv['BT-112']);
  if (bt109 !== undefined)
    check(
      'BR-CO-15',
      ['BT-112', 'BT-109', 'BT-110'],
      bt109 + (bt110 ?? 0),
      bt112,
      'total with VAT (BT-112)'
    );
  if (bt112 !== undefined) {
    check(
      'BR-CO-16',
      ['BT-115', 'BT-112', 'BT-113', 'BT-114'],
      bt112 - (num(inv['BT-113']) ?? 0) + (num(inv['BT-114']) ?? 0),
      num(inv['BT-115']),
      'amount due (BT-115)'
    );
  }
  return issues;
}

/** Extract embedded attachments (BT-125) from BG-24: the file goes to `attachments`, not into the JSON. */
function takeAttachments(inv: BtObject): ReadAttachment[] {
  const out: ReadAttachment[] = [];
  for (const doc of (inv['BG-24'] as BtObject[] | undefined) ?? []) {
    const content = doc['BT-125'];
    if (typeof content !== 'string') continue;
    out.push({
      id: String(doc['BT-122'] ?? ''),
      filename: String(doc['BT-125-2'] ?? doc['BT-122'] ?? `anlage-${out.length + 1}`),
      mimeType: String(doc['BT-125-1'] ?? 'application/octet-stream'),
      base64: content.replace(/\s+/g, ''),
    });
    delete doc['BT-125'];
  }
  return out;
}

export function readEInvoiceXml(
  bytes: Buffer,
  container: 'xml' | 'pdf' = 'xml',
  embeddedName?: string
): ReadOutcome {
  let parsed;
  try {
    parsed = parseXml(bytes);
  } catch (err) {
    if (err instanceof XmlReadError) return { kind: 'none', reason: err.message, container };
    throw err;
  }
  const { root, namespace, node } = parsed;
  const r = new XReader();
  let invoice: BtObject;
  let syntax: 'cii' | 'ubl';
  let documentType: 'invoice' | 'credit-note' = 'invoice';
  if (root === 'CrossIndustryInvoice' && namespace === CII_NS) {
    syntax = 'cii';
    invoice = readCii(r, node);
  } else if (root === 'Invoice' && namespace === UBL_INVOICE_NS) {
    syntax = 'ubl';
    invoice = readUbl(r, node, 'invoice');
  } else if (root === 'CreditNote' && namespace === UBL_CREDIT_NS) {
    syntax = 'ubl';
    documentType = 'credit-note';
    invoice = readUbl(r, node, 'credit-note');
  } else if (root === 'CrossIndustryDocument' && namespace === ZUGFERD1_NS) {
    return {
      kind: 'none',
      reason: 'ZUGFeRD 1.0 (CrossIndustryDocument) is not read — it predates EN 16931',
      container,
    };
  } else {
    return {
      kind: 'none',
      reason: `the XML is no CII or UBL invoice (root ${root}${namespace ? ` in ${namespace}` : ''})`,
      container,
    };
  }
  // CII has one document for both; a credit note is what the code list provides for it (UNTDID 1001).
  if (syntax === 'cii' && CREDIT_NOTE_CODES.has(String(invoice['BT-3'])))
    documentType = 'credit-note';

  const attachments = takeAttachments(invoice);
  const unreadAll = r.unread(node, root);
  const issues = arithmeticIssues(invoice);
  if (unreadAll.length) {
    issues.push({
      level: 'info',
      rule: 'MORFIRA-READ-UNREAD',
      bt: [],
      message: `${unreadAll.length} element(s) with content are not part of the read result (see unread)`,
      source: 'reader',
    });
  }
  return {
    kind: 'e-invoice',
    syntax,
    documentType,
    container,
    ...(embeddedName ? { embeddedName } : {}),
    standard: standardOf(invoice['BT-24']),
    invoice,
    attachments,
    issues,
    unread: unreadAll.slice(0, 50),
    xmlSha256: sha256(bytes),
    xml: bytes.toString('utf8'),
  };
}

/** Read a file from the inbox: XML directly, PDF via the embedded XML, otherwise "none". */
export async function readEInvoiceFile(bytes: Buffer): Promise<ReadOutcome> {
  if (isPdf(bytes)) {
    let files: Map<string, Buffer>;
    try {
      files = embeddedFiles(
        await PDFDocument.load(bytes, { updateMetadata: false, ignoreEncryption: true })
      );
    } catch (err) {
      return {
        kind: 'none',
        reason: `the PDF cannot be read: ${String((err as Error)?.message ?? err).slice(0, 200)}`,
        container: 'pdf',
      };
    }
    const byName = [...files.entries()];
    const hit =
      byName.find(([name]) => EMBEDDED_NAMES.includes(name.toLowerCase())) ??
      byName.find(([name]) => name.toLowerCase().endsWith('.xml'));
    if (!hit)
      return { kind: 'none', reason: 'the PDF carries no embedded invoice XML', container: 'pdf' };
    return readEInvoiceXml(hit[1], 'pdf', hit[0]);
  }
  const head = bytes
    .subarray(0, 512)
    .toString('utf8')
    .replace(/^\uFEFF/, '')
    .trimStart();
  if (head.startsWith('<')) return readEInvoiceXml(bytes, 'xml');
  return { kind: 'none', reason: 'the file is neither XML nor PDF', container: 'other' };
}
