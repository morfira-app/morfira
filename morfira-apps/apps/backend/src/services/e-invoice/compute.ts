import type { EInvoice, EInvoiceLine } from '@morfira/zod-schemas';

/**
 * The totals of an e-invoice (BG-22) and its tax breakdown (BG-23), computed from the
 * lines, allowances and charges (spike V1, condition A3).
 *
 * **Why the step computes and not the app:** the library takes over `LegalMonetaryTotal` and
 * `TaxTotal` as they are supplied — an app that miscalculates would send an invoice
 * that only the recipient rejects (BR-CO-*). Here there is exactly one place where computation
 * happens, and it computes the way the validation rules recompute: line amount rounded commercially to the cent,
 * tax per category and rate from the sum of the basis (BR-CO-17), not per line.
 */

/** Commercial rounding to the cent; the epsilon catches binary remainders like 1.005 → 1.00499…. */
export function roundCents(value: number): number {
  const sign = value < 0 ? -1 : 1;
  return (sign * Math.round(Math.abs(value) * 100 + 1e-9)) / 100;
}

export interface ComputedLine {
  line: EInvoiceLine;
  /** BT-131 */
  net: number;
  /** BT-152, with 0 as the default outside the rule set. */
  rate: number;
}

export interface ComputedAllowanceCharge {
  charge: boolean;
  /** BT-92 / BT-99 */
  amount: number;
  base?: number;
  percent?: number;
  category: string;
  rate: number;
  reason?: string;
  reasonCode?: string;
}

export interface VatBreakdown {
  /** BT-118 */
  category: string;
  /** BT-119 */
  rate: number;
  /** BT-116 */
  taxable: number;
  /** BT-117 */
  tax: number;
  /** BT-121 / BT-120 */
  reasonCode?: string;
  reasonText?: string;
}

export interface EInvoiceTotals {
  lines: ComputedLine[];
  allowanceCharges: ComputedAllowanceCharge[];
  breakdown: VatBreakdown[];
  /** BT-106 */
  lineTotal: number;
  /** BT-107 */
  allowanceTotal: number;
  /** BT-108 */
  chargeTotal: number;
  /** BT-109 */
  taxExclusive: number;
  /** BT-110 */
  tax: number;
  /** BT-112 */
  taxInclusive: number;
  /** BT-113 */
  prepaid: number;
  /** BT-115 */
  payable: number;
}

/**
 * Default exemption reasons. § 13b has an unambiguous code and wording — the app does not need to
 * know it. For "steuerfrei" (tax-exempt) (E) there is none: which exemption applies (§ 4 no. … UStG) is known
 * only to the app, and BR-E-10 demands the reason.
 */
const DEFAULT_REASONS: Record<string, { code: string; text: string }> = {
  AE: { code: 'VATEX-EU-AE', text: 'Steuerschuldnerschaft des Leistungsempfängers' },
};

const rateOf = (category: string, rate: number | undefined): number =>
  rate ?? (category === 'S' ? Number.NaN : 0);

export function computeTotals(inv: EInvoice): EInvoiceTotals {
  const lines: ComputedLine[] = inv['BG-25'].map((line) => {
    const baseQuantity = line['BT-149'] && line['BT-149'] > 0 ? line['BT-149'] : 1;
    return {
      line,
      net: roundCents((line['BT-129'] * line['BT-146']) / baseQuantity),
      rate: rateOf(line['BT-151'], line['BT-152']),
    };
  });

  const allowanceCharges: ComputedAllowanceCharge[] = [
    ...(inv['BG-20'] ?? []).map((a) => ({
      charge: false,
      amount: amountOf(a['BT-92'], a['BT-93'], a['BT-94']),
      ...(a['BT-93'] !== undefined ? { base: a['BT-93'] } : {}),
      ...(a['BT-94'] !== undefined ? { percent: a['BT-94'] } : {}),
      category: a['BT-95'],
      rate: rateOf(a['BT-95'], a['BT-96']),
      ...(a['BT-97'] ? { reason: a['BT-97'] } : {}),
      ...(a['BT-98'] ? { reasonCode: a['BT-98'] } : {}),
    })),
    ...(inv['BG-21'] ?? []).map((c) => ({
      charge: true,
      amount: amountOf(c['BT-99'], c['BT-100'], c['BT-101']),
      ...(c['BT-100'] !== undefined ? { base: c['BT-100'] } : {}),
      ...(c['BT-101'] !== undefined ? { percent: c['BT-101'] } : {}),
      category: c['BT-102'],
      rate: rateOf(c['BT-102'], c['BT-103']),
      ...(c['BT-104'] ? { reason: c['BT-104'] } : {}),
      ...(c['BT-105'] ? { reasonCode: c['BT-105'] } : {}),
    })),
  ];

  // Basis per (category, rate) — in order of first occurrence, so that the output
  // stays the same for the same input.
  const groups = new Map<string, { category: string; rate: number; taxable: number }>();
  const add = (category: string, rate: number, amount: number) => {
    const key = `${category}|${rate}`;
    const g = groups.get(key) ?? { category, rate, taxable: 0 };
    g.taxable = roundCents(g.taxable + amount);
    groups.set(key, g);
  };
  for (const l of lines) add(l.line['BT-151'], l.rate, l.net);
  for (const ac of allowanceCharges) add(ac.category, ac.rate, ac.charge ? ac.amount : -ac.amount);

  const reasons = inv['BG-23'] ?? [];
  const breakdown: VatBreakdown[] = [...groups.values()].map((g) => {
    const given =
      reasons.find((r) => r['BT-118'] === g.category && r['BT-119'] === g.rate) ??
      reasons.find((r) => r['BT-118'] === g.category && r['BT-119'] === undefined);
    const fallback = DEFAULT_REASONS[g.category];
    const reasonCode = given?.['BT-121'] ?? (given?.['BT-120'] ? undefined : fallback?.code);
    const reasonText = given?.['BT-120'] ?? (given?.['BT-121'] ? undefined : fallback?.text);
    return {
      category: g.category,
      rate: g.rate,
      taxable: g.taxable,
      tax: roundCents((g.taxable * (Number.isNaN(g.rate) ? 0 : g.rate)) / 100),
      ...(reasonCode ? { reasonCode } : {}),
      ...(reasonText ? { reasonText } : {}),
    };
  });

  const lineTotal = roundCents(lines.reduce((s, l) => s + l.net, 0));
  const allowanceTotal = roundCents(
    allowanceCharges.filter((a) => !a.charge).reduce((s, a) => s + a.amount, 0)
  );
  const chargeTotal = roundCents(
    allowanceCharges.filter((a) => a.charge).reduce((s, a) => s + a.amount, 0)
  );
  const taxExclusive = roundCents(lineTotal - allowanceTotal + chargeTotal);
  const tax = roundCents(breakdown.reduce((s, b) => s + b.tax, 0));
  const taxInclusive = roundCents(taxExclusive + tax);
  const prepaid = roundCents(inv['BT-113'] ?? 0);
  return {
    lines,
    allowanceCharges,
    breakdown,
    lineTotal,
    allowanceTotal,
    chargeTotal,
    taxExclusive,
    tax,
    taxInclusive,
    prepaid,
    payable: roundCents(taxInclusive - prepaid),
  };
}

/** Amount directly, otherwise percentage of the basis; if both are missing, NaN remains for the pre-check. */
function amountOf(amount?: number, base?: number, percent?: number): number {
  if (amount !== undefined) return roundCents(amount);
  if (base !== undefined && percent !== undefined) return roundCents((base * percent) / 100);
  return Number.NaN;
}
