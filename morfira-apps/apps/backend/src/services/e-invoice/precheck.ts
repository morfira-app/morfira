import type { EInvoice, EInvoiceFormat } from '@morfira/zod-schemas';

import type { EInvoiceTotals } from './compute.js';
import { formatTraits } from './formats.js';
import { hasValidLeitwegCheckDigits, looksLikeLeitwegId } from './leitweg-id.js';

/**
 * The pre-check (spike V1, condition A2): what can be read from the contract itself, **before**
 * the library is called.
 *
 * **Why it exists next to the validation service:** the library only checks its own JSON schema — it generates a
 * § 13b invoice without any identifier of the customer without a message. The validation service is optional
 * (E5). Without it the pre-check would be the only hurdle before an invoice that the recipient
 * rejects. It does not replace it: it knows the rules that are most often violated when
 * building — mandatory fields per format, tax category and rate —, not the whole rule set.
 *
 * **The rule numbers are those of the validators**, not invented ones. Each was determined against KoSIT 1.6.3
 * (XRechnung configuration 2026-08-31): the same broken invoice, the same number. This way
 * a message speaks the same language whether it comes from the pre-check or from the validation service, and the
 * assistant does not need to know where it comes from.
 */

export type EInvoiceIssueLevel = 'error' | 'warning' | 'info';

export interface EInvoiceIssue {
  level: EInvoiceIssueLevel;
  /** Rule number of the validator (`BR-DE-15`) or a `MORFIRA-…` hint from the step itself. */
  rule: string;
  /** The business terms concerned — the key the app has to change. */
  bt: string[];
  message: string;
  /**
   * `precheck` = before generating, `validator` = validation service, `generator` = transformation on generating,
   * `reader` = when reading an incoming invoice (ADR 0319).
   */
  source: 'precheck' | 'validator' | 'generator' | 'reader';
}

/**
 * Allowed MIME types of embedded attachments (BR-CL-24). A bill of quantities as a Word file
 * would be rejected by the recipient — hence here and not only at the validation service.
 */
export const EMBEDDABLE_MIME_TYPES = [
  'application/pdf',
  'image/png',
  'image/jpeg',
  'text/csv',
  'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet',
  'application/vnd.oasis.opendocument.spreadsheet',
] as const;

const isXRechnung = (format: EInvoiceFormat) => formatTraits(format).xrechnung;
const isCii = (format: EInvoiceFormat) => formatTraits(format).syntax === 'cii';

/** Rule per tax category: seller identifier (…-02) and rate in line/allowance/charge (…-05/06/07). */
const CATEGORY_RULE: Record<string, string> = { S: 'BR-S', Z: 'BR-Z', E: 'BR-E', AE: 'BR-AE' };

export function precheck(
  inv: EInvoice,
  totals: EInvoiceTotals,
  format: EInvoiceFormat,
  attachments: Array<{ filename: string; contentType: string }> = []
): EInvoiceIssue[] {
  const issues: EInvoiceIssue[] = [];
  const error = (rule: string, bt: string[], message: string) =>
    issues.push({ level: 'error', rule, bt, message, source: 'precheck' });
  const warning = (rule: string, bt: string[], message: string) =>
    issues.push({ level: 'warning', rule, bt, message, source: 'precheck' });

  // ── Tax category and rate ─────────────────────────────────────────────────
  const rateRule = (category: string, rate: number, suffix: string, bt: string, where: string) => {
    const prefix = CATEGORY_RULE[category] ?? 'BR-S';
    if (category === 'S' && !(rate > 0)) {
      error(
        `${prefix}-${suffix}`,
        [bt],
        `${where}: VAT category S needs a VAT rate above 0 (${bt})`
      );
    } else if (category !== 'S' && rate !== 0) {
      error(
        `${prefix}-${suffix}`,
        [bt],
        `${where}: VAT category ${category} needs a VAT rate of 0 (${bt})`
      );
    }
  };
  totals.lines.forEach((l, i) =>
    rateRule(l.line['BT-151'], l.rate, '05', 'BT-152', `line ${l.line['BT-126'] ?? i + 1}`)
  );
  totals.allowanceCharges.forEach((ac, i) => {
    rateRule(
      ac.category,
      ac.rate,
      ac.charge ? '07' : '06',
      ac.charge ? 'BT-103' : 'BT-96',
      `${ac.charge ? 'charge' : 'allowance'} ${i + 1}`
    );
    if (Number.isNaN(ac.amount)) {
      const bt = ac.charge ? ['BT-99', 'BT-100', 'BT-101'] : ['BT-92', 'BT-93', 'BT-94'];
      error(
        ac.charge ? 'BR-36' : 'BR-31',
        bt,
        `${ac.charge ? 'charge' : 'allowance'} ${i + 1}: needs an amount (${bt[0]}) or base and percentage (${bt[1]}, ${bt[2]})`
      );
    }
    if (!ac.reason && !ac.reasonCode) {
      const bt = ac.charge ? ['BT-104', 'BT-105'] : ['BT-97', 'BT-98'];
      error(
        ac.charge ? 'BR-38' : 'BR-33',
        bt,
        `${ac.charge ? 'charge' : 'allowance'} ${i + 1}: needs a reason (${bt[0]}) or a reason code (${bt[1]})`
      );
    }
  });

  // ── Identifiers per category ────────────────────────────────────────────────
  const categories = new Set(totals.breakdown.map((b) => b.category));
  const firstCategory = [...categories][0];
  if (firstCategory && !inv['BT-31'] && !inv['BT-32']) {
    error(
      `${CATEGORY_RULE[firstCategory] ?? 'BR-S'}-02`,
      ['BT-31', 'BT-32'],
      'the seller needs a VAT identifier (BT-31) or a tax registration number (BT-32)'
    );
  }
  if (categories.has('AE') && !inv['BT-48'] && !inv['BT-47']) {
    error(
      'BR-AE-02',
      ['BT-48', 'BT-47'],
      'reverse charge (AE) needs the buyer VAT identifier (BT-48) or the buyer legal registration identifier (BT-47)'
    );
  }
  for (const b of totals.breakdown) {
    if (b.category === 'E' && !b.reasonCode && !b.reasonText) {
      error(
        'BR-E-10',
        ['BT-120', 'BT-121'],
        'exempt (E) needs an exemption reason: add { "BT-118": "E", "BT-120": "…" } to BG-23'
      );
    }
  }

  // ── Periods ───────────────────────────────────────────────────────────────
  if (inv['BT-73'] && inv['BT-74'] && inv['BT-74'] < inv['BT-73']) {
    error('BR-29', ['BT-73', 'BT-74'], 'the invoicing period ends before it starts');
  }
  for (const l of inv['BG-25']) {
    if (l['BT-134'] && l['BT-135'] && l['BT-135'] < l['BT-134']) {
      error(
        'BR-30',
        ['BT-134', 'BT-135'],
        `line ${l['BT-126']}: the line period ends before it starts`
      );
    }
  }

  // ── Electronic addresses need a scheme ─────────────────────────────────────
  if (inv['BT-34'] && !inv['BT-34-1'] && !inv['BT-34'].includes('@')) {
    error(
      'BR-62',
      ['BT-34-1'],
      'the seller electronic address (BT-34) needs a scheme (BT-34-1) unless it is an e-mail address'
    );
  }
  if (inv['BT-49'] && !inv['BT-49-1'] && !inv['BT-49'].includes('@')) {
    error(
      'BR-63',
      ['BT-49-1'],
      'the buyer electronic address (BT-49) needs a scheme (BT-49-1) unless it is an e-mail address'
    );
  }

  // ── Payment ───────────────────────────────────────────────────────────────
  if ((inv['BT-81'] === '30' || inv['BT-81'] === '58') && !(inv['BG-17'] ?? []).length) {
    error(
      isXRechnung(format) ? 'BR-DE-23-a' : isCii(format) ? 'CII-SR-470' : 'BR-DE-23-a',
      ['BG-17', 'BT-84'],
      `payment means ${inv['BT-81']} (credit transfer) needs the account (BG-17 with BT-84)`
    );
  }

  // ── XRechnung mandatory fields (CIUS) ───────────────────────────────────────
  if (isXRechnung(format)) {
    const need = (rule: string, bt: string, what: string) => {
      if (!inv[bt as keyof EInvoice]) error(rule, [bt], `XRechnung needs ${what} (${bt})`);
    };
    need('BR-DE-15', 'BT-10', 'the buyer reference — a Leitweg-ID or any reference the buyer gave');
    need('PEPPOL-EN16931-R020', 'BT-34', 'the seller electronic address');
    need('PEPPOL-EN16931-R010', 'BT-49', 'the buyer electronic address');
    need('BR-DE-3', 'BT-37', 'the seller city');
    need('BR-DE-4', 'BT-38', 'the seller post code');
    need('BR-DE-8', 'BT-52', 'the buyer city');
    need('BR-DE-9', 'BT-53', 'the buyer post code');
    need('BR-DE-1', 'BT-81', 'payment instructions — the payment means code');
    if (!inv['BT-41'] && !inv['BT-42'] && !inv['BT-43']) {
      error(
        'BR-DE-2',
        ['BT-41', 'BT-42', 'BT-43'],
        'XRechnung needs the seller contact (BT-41 name, BT-42 phone, BT-43 e-mail)'
      );
    } else {
      need('BR-DE-5', 'BT-41', 'the seller contact name');
      need('BR-DE-6', 'BT-42', 'the seller contact phone');
      need('BR-DE-7', 'BT-43', 'the seller contact e-mail');
    }
    if (inv['BT-3'] === '384' && !(inv['BG-3'] ?? []).length) {
      warning(
        'BR-DE-26',
        ['BG-3'],
        'a corrected invoice (384) should reference the invoice it corrects (BG-3)'
      );
    }
  }

  // ── Leitweg-ID (ADR 0327) ─────────────────────────────────────────────────
  // Only what looks like one: `BT-10` is some character of the buyer for business customers.
  const buyerReference = inv['BT-10'];
  if (buyerReference && looksLikeLeitwegId(buyerReference)) {
    if (!hasValidLeitwegCheckDigits(buyerReference)) {
      warning(
        'MORFIRA-LEITWEG-ID',
        ['BT-10'],
        `'${buyerReference}' looks like a Leitweg-ID, but its check digits do not match — the public buyer's portal would reject the invoice; compare it with the ID from the order`
      );
    }
    const traits = formatTraits(format);
    if (!traits.xrechnung || traits.embeddedXml) {
      issues.push({
        level: 'info',
        rule: 'MORFIRA-LEITWEG-FORMAT',
        bt: ['BT-10'],
        message: `a Leitweg-ID addresses a public buyer — their portals take XRechnung as plain XML (the federal OZG-RE accepts no PDF): use format "xrechnung-cii"`,
        source: 'precheck',
      });
    }
  }

  // ── Attachments ───────────────────────────────────────────────────────────────
  for (const a of attachments) {
    if (!(EMBEDDABLE_MIME_TYPES as readonly string[]).includes(a.contentType)) {
      error(
        'BR-CL-24',
        ['BT-125'],
        `attachment '${a.filename}' (${a.contentType}) cannot be embedded — allowed: PDF, PNG, JPEG, CSV, XLSX, ODS`
      );
    }
  }

  return issues;
}
