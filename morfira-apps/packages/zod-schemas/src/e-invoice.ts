import { z } from 'zod';

/**
 * The contract of the `e_invoice` step (ADR 0315): an invoice as JSON
 * whose keys are the **business terms of EN 16931**.
 *
 * **Why BT numbers and not the library's input format:** the validation messages speak BT
 * (“BR-AE-02 … Buyer VAT identifier (BT-48)”). If the contract carries the same names, the
 * assistant finds the place it has to change without a translation table. And the library stays
 * exchangeable — its input format is UBL-shaped JSON (spike V1), XRechnung 4.0 comes in 2027.
 *
 * **Why flat:** BT numbers are unique in the standard. Groups that occur at most once per invoice (or per
 * line) — seller, buyer, addresses, contact — therefore need
 * no level of their own; only **repeatable** groups are lists (BG-1, BG-3, BG-17, BG-20, BG-21,
 * BG-23, BG-24, BG-25 and per line BG-32). This way the JSON arises with a single
 * `json_build_object`, and a message “BT-48 missing” hits exactly one key.
 *
 * **What is not in the contract:** totals and tax breakdown (BG-22, BG-23 except the
 * exemption reasons) and the line amounts (BT-131). The step computes them from the lines
 * (spike V1, condition A3) — an app that supplies them could miscalculate, and the library
 * would take over the error unchecked.
 *
 * **Unknown keys are rejected** (`strict`): a typo like `BT-480` would otherwise
 * silently drop out, and the invoice would go out without a VAT ID.
 */

/** Invoice types (BT-3) that the step knows. 381 (credit note) needs its own document in UBL. */
export const E_INVOICE_TYPE_CODES = ['380', '326', '384', '386', '875', '876', '877'] as const;

/**
 * VAT categories (BT-151, BT-95, BT-102, BT-118). Deliberately only the four that a
 * trade business needs domestically: standard rate, zero rate (e.g. photovoltaics), tax-exempt and
 * § 13b. Intra-community supply, export and “not taxable” bring their own mandatory statements
 * and come only with a case that tests them.
 */
export const E_INVOICE_VAT_CATEGORIES = ['S', 'Z', 'E', 'AE'] as const;

/**
 * The formats the step generates. The three XML formats since phase 1 (ADR 0315); plus ZUGFeRD
 * (ADR 0318): a PDF/A-3 whose visual part is a report and which carries the XML embedded —
 * `zugferd` with CII EN 16931 (`factur-x.xml`), `zugferd-xrechnung` with XRechnung CII (`xrechnung.xml`).
 */
export const E_INVOICE_FORMATS = [
  'xrechnung-cii',
  'xrechnung-ubl',
  'cii',
  'zugferd',
  'zugferd-xrechnung',
] as const;
export type EInvoiceFormat = (typeof E_INVOICE_FORMATS)[number];

/** Formats that output a PDF and therefore need a visual part (`pdf`). */
export const E_INVOICE_PDF_FORMATS = [
  'zugferd',
  'zugferd-xrechnung',
] as const satisfies readonly EInvoiceFormat[];

export function isPdfEInvoiceFormat(format: string): boolean {
  return (E_INVOICE_PDF_FORMATS as readonly string[]).includes(format);
}

/** `auto`: validate if a validation service is there, otherwise “not checked”; `required`: abort without a validation service. */
export const E_INVOICE_VALIDATION_MODES = ['auto', 'required'] as const;

/**
 * Validation on **reading** (ADR 0319): as on generating, plus `off` — an incoming invoice must be
 * read even if nobody wants to validate it (e.g. because the sender has already validated it).
 */
export const E_INVOICE_READ_VALIDATION_MODES = ['auto', 'required', 'off'] as const;

/**
 * A number where text is required becomes text (ADR 0326): `json_build_object` outputs an integer column
 * — line number, customer number, invoice type — as a JSON number, and “Expected string, received
 * number” stopped a correctly built invoice. Only finite numbers; everything else is reported by the type
 * afterwards as before (a `union` turned it into a meaningless “Invalid input”).
 */
const numberAsText = (value: unknown) =>
  typeof value === 'number' && Number.isFinite(value) ? String(value) : value;
const text = z.preprocess(numberAsText, z.string().trim().min(1));
const date = z.string().regex(/^\d{4}-\d{2}-\d{2}$/, 'expected a date as YYYY-MM-DD');
/**
 * Amounts and quantities as a number or number text: `pg` delivers `numeric` as text, `json_build_object`
 * as a number — both should work.
 */
const decimal = z.union([
  z.number().finite(),
  z
    .string()
    .trim()
    .regex(/^-?\d+(\.\d+)?$/, 'expected a number')
    .transform(Number),
]);
const country = z.string().regex(/^[A-Z]{2}$/, 'expected an ISO 3166-1 alpha-2 country code');
const vatCategory = z.enum(E_INVOICE_VAT_CATEGORIES);

export const eInvoiceNoteSchema = z.object({ 'BT-21': text.optional(), 'BT-22': text }).strict();

export const eInvoicePrecedingSchema = z
  .object({ 'BT-25': text, 'BT-26': date.optional() })
  .strict();

export const eInvoiceCreditTransferSchema = z
  .object({ 'BT-84': text, 'BT-85': text.optional(), 'BT-86': text.optional() })
  .strict();

/** Discount at document level (BG-20): amount directly or as a percentage of a base. */
export const eInvoiceAllowanceSchema = z
  .object({
    'BT-92': decimal.optional(),
    'BT-93': decimal.optional(),
    'BT-94': decimal.optional(),
    'BT-95': vatCategory,
    'BT-96': decimal.optional(),
    'BT-97': text.optional(),
    'BT-98': text.optional(),
  })
  .strict();

/** Surcharge at document level (BG-21), built like the discount. */
export const eInvoiceChargeSchema = z
  .object({
    'BT-99': decimal.optional(),
    'BT-100': decimal.optional(),
    'BT-101': decimal.optional(),
    'BT-102': vatCategory,
    'BT-103': decimal.optional(),
    'BT-104': text.optional(),
    'BT-105': text.optional(),
  })
  .strict();

/** Only the exemption reason per category — the step computes the amounts of the breakdown. */
export const eInvoiceVatReasonSchema = z
  .object({
    'BT-118': vatCategory,
    'BT-119': decimal.optional(),
    'BT-120': text.optional(),
    'BT-121': text.optional(),
  })
  .strict();

/** Reference to a supporting document (BG-24). The file itself travels via `attachments` of the step. */
export const eInvoiceSupportingDocSchema = z
  .object({ 'BT-122': text, 'BT-123': text.optional(), 'BT-124': text.optional() })
  .strict();

export const eInvoiceLineSchema = z
  .object({
    'BT-126': text,
    'BT-127': text.optional(),
    'BT-129': decimal,
    'BT-130': text,
    'BT-132': text.optional(),
    'BT-133': text.optional(),
    'BT-134': date.optional(),
    'BT-135': date.optional(),
    'BT-146': decimal,
    'BT-148': decimal.optional(),
    'BT-149': decimal.optional(),
    'BT-150': text.optional(),
    'BT-151': vatCategory,
    'BT-152': decimal.optional(),
    'BT-153': text,
    'BT-154': text.optional(),
    'BT-155': text.optional(),
    'BT-156': text.optional(),
    'BG-32': z.array(z.object({ 'BT-160': text, 'BT-161': text }).strict()).optional(),
  })
  .strict();

export const eInvoiceSchema = z
  .object({
    // Header
    'BT-1': text,
    'BT-2': date,
    'BT-3': z.preprocess(numberAsText, z.enum(E_INVOICE_TYPE_CODES)),
    'BT-5': z
      .string()
      .regex(/^[A-Z]{3}$/)
      .default('EUR'), // format-locale: ok (e-invoice default currency; EU-wide invoicing follows in AP10)
    'BT-7': date.optional(),
    'BT-9': date.optional(),
    'BT-10': text.optional(),
    'BT-11': text.optional(),
    'BT-12': text.optional(),
    'BT-13': text.optional(),
    'BT-20': text.optional(),
    'BG-1': z.array(eInvoiceNoteSchema).optional(),
    'BG-3': z.array(eInvoicePrecedingSchema).optional(),
    // Seller (BG-4, BG-5, BG-6)
    'BT-27': text,
    'BT-28': text.optional(),
    'BT-29': text.optional(),
    'BT-29-1': text.optional(),
    'BT-30': text.optional(),
    'BT-30-1': text.optional(),
    'BT-31': text.optional(),
    'BT-32': text.optional(),
    'BT-33': text.optional(),
    'BT-34': text.optional(),
    'BT-34-1': text.optional(),
    'BT-35': text.optional(),
    'BT-36': text.optional(),
    'BT-162': text.optional(),
    'BT-37': text.optional(),
    'BT-38': text.optional(),
    'BT-39': text.optional(),
    'BT-40': country,
    'BT-41': text.optional(),
    'BT-42': text.optional(),
    'BT-43': text.optional(),
    // Buyer (BG-7, BG-8, BG-9)
    'BT-44': text,
    'BT-45': text.optional(),
    'BT-46': text.optional(),
    'BT-46-1': text.optional(),
    'BT-47': text.optional(),
    'BT-47-1': text.optional(),
    'BT-48': text.optional(),
    'BT-49': text.optional(),
    'BT-49-1': text.optional(),
    'BT-50': text.optional(),
    'BT-51': text.optional(),
    'BT-163': text.optional(),
    'BT-52': text.optional(),
    'BT-53': text.optional(),
    'BT-54': text.optional(),
    'BT-55': country,
    'BT-56': text.optional(),
    'BT-57': text.optional(),
    'BT-58': text.optional(),
    // Delivery (BG-13, BG-15) and billing period (BG-14)
    'BT-70': text.optional(),
    'BT-72': date.optional(),
    'BT-73': date.optional(),
    'BT-74': date.optional(),
    'BT-75': text.optional(),
    'BT-76': text.optional(),
    'BT-165': text.optional(),
    'BT-77': text.optional(),
    'BT-78': text.optional(),
    'BT-79': text.optional(),
    'BT-80': country.optional(),
    // Payment (BG-16, BG-17)
    'BT-81': text.optional(),
    'BT-82': text.optional(),
    'BT-83': text.optional(),
    'BG-17': z.array(eInvoiceCreditTransferSchema).optional(),
    // Discounts, surcharges, prepayment, exemption reasons, supporting documents
    'BG-20': z.array(eInvoiceAllowanceSchema).optional(),
    'BG-21': z.array(eInvoiceChargeSchema).optional(),
    'BT-113': decimal.optional(),
    'BG-23': z.array(eInvoiceVatReasonSchema).optional(),
    'BG-24': z.array(eInvoiceSupportingDocSchema).optional(),
    // Lines
    'BG-25': z.array(eInvoiceLineSchema).min(1, 'an invoice needs at least one line (BG-25)'),
  })
  .strict();

export type EInvoiceInput = z.input<typeof eInvoiceSchema>;
export type EInvoice = z.output<typeof eInvoiceSchema>;
export type EInvoiceLine = z.output<typeof eInvoiceLineSchema>;
