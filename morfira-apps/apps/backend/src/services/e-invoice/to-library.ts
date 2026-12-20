import type { Invoice } from '@e-invoice-eu/core';
import type { EInvoice, EInvoiceFormat } from '@morfira/zod-schemas';

import type { EInvoiceTotals } from './compute.js';
import { formatTraits } from './formats.js';
import type { EInvoiceIssue } from './precheck.js';

/**
 * From the contract by BT numbers to the input format of `@e-invoice-eu/core` (UBL-shaped JSON). The
 * only place that speaks both languages — when the library is replaced (XRechnung 4.0
 * arrives in 2027), this file changes, not the apps' contract.
 *
 * Two transformations are necessary because the library does not do them itself (spike V1):
 * - **A1:** CII allows only **one** reference to a preceding invoice (`InvoiceReferencedDocument`
 *   0..1, the standard BG-3 0..n). The library would write all of them in, the XML would be invalid. In CII
 *   the last reference stays; all are additionally in the invoice text (BT-22) — for a
 *   final invoice after partial payments the BMF letter of 2026-10-15 demands the text anyway.
 * - **A4:** 3.4.0 packs several notes in CII into a single `IncludedNote` (warning CII-SR-030).
 *   Until 3.4.2 reaches the minimum age, they are merged into one note in CII.
 * - **Supporting documents (BG-24) in CII:** the library maps `cac:AdditionalDocumentReference` as a
 *   single object, but its own input schema demands a list — every attachment and every
 *   reference **silently dropped** in CII (3.4.0 through `main`, found 2026-10-24 while building ZUGFeRD).
 *   In CII `ciiAgreementAdditions` therefore writes them into the XML itself after the mapping.
 * - **BT-11 and BT-13 in Factur-X EN 16931:** the library assigns both to the EXTENDED profile and
 *   leaves them out in `zugferd` (3.4.0 through `main`, found 2026-10-24 via the reader, ADR 0319).
 *   `ciiAgreementAdditions` adds them when they are missing.
 * - **Gross price (BT-148) in CII:** the library (3.4.0 through `main`, as of 2026-10-23) writes the
 *   discount to the *net* price and loses the gross price (warning CII-SR-142). In CII
 *   BT-148 is therefore dropped with a hint; the net price (BT-146) carries the amount completely anyway.
 */

export interface LibraryAttachment {
  filename: string;
  contentType: string;
  content: Buffer;
  description?: string;
}

/** Output numbers without binary noise (0.1 + 0.2 → "0.3"). */
const num = (n: number): string => String(Number(n.toFixed(6)));
const money = (n: number): string => n.toFixed(2);

const defined = <T extends Record<string, unknown>>(o: T): T =>
  Object.fromEntries(Object.entries(o).filter(([, v]) => v !== undefined && v !== null)) as T;

function germanDate(iso: string): string {
  const [y, m, d] = iso.split('-');
  return `${d}.${m}.${y}`;
}

export function toLibraryInvoice(
  inv: EInvoice,
  totals: EInvoiceTotals,
  format: EInvoiceFormat,
  attachments: LibraryAttachment[] = []
): { invoice: Invoice; issues: EInvoiceIssue[]; postProcessor?: CiiPostProcessor } {
  const issues: EInvoiceIssue[] = [];
  const cii = formatTraits(format).syntax === 'cii';
  const cur = inv['BT-5'];
  const amount = (key: string, value: number) => ({
    [key]: money(value),
    [`${key}@currencyID`]: cur,
  });

  // ── Notes and preceding invoices (A1, A4) ──────────────────────────────────
  const notes = (inv['BG-1'] ?? []).map((n) => n['BT-22']);
  let preceding = inv['BG-3'] ?? [];
  if (cii && preceding.length > 1) {
    notes.push(
      `Vorausgegangene Rechnungen: ${preceding
        .map((p) => (p['BT-26'] ? `${p['BT-25']} vom ${germanDate(p['BT-26'])}` : p['BT-25']))
        .join(', ')}.`
    );
    preceding = preceding.slice(-1);
    issues.push({
      level: 'info',
      rule: 'MORFIRA-CII-BG3',
      bt: ['BG-3', 'BT-22'],
      message:
        'CII carries only one preceding invoice reference: the last one stays in BG-3, all of them are listed in the invoice note (BT-22)',
      source: 'generator',
    });
  }
  const noteOut = cii && notes.length > 1 ? [notes.join('\n\n')] : notes;
  if (cii && notes.length > 1 && (inv['BG-1'] ?? []).length > 1) {
    issues.push({
      level: 'info',
      rule: 'MORFIRA-CII-NOTES',
      bt: ['BG-1'],
      message: 'several invoice notes were joined into one (CII, library 3.4.0)',
      source: 'generator',
    });
  }
  const subjectCode = inv['BG-1']?.[0]?.['BT-21'];

  // ── Parties ─────────────────────────────────────────────────────────────
  const sellerTax = [
    ...(inv['BT-31']
      ? [{ 'cbc:CompanyID': inv['BT-31'], 'cac:TaxScheme': { 'cbc:ID': 'VAT' } }]
      : []),
    ...(inv['BT-32']
      ? [{ 'cbc:CompanyID': inv['BT-32'], 'cac:TaxScheme': { 'cbc:ID': 'FC' } }]
      : []),
  ];
  const seller = defined({
    ...(inv['BT-34']
      ? { 'cbc:EndpointID': inv['BT-34'], 'cbc:EndpointID@schemeID': inv['BT-34-1'] ?? 'EM' }
      : {}),
    'cac:PartyIdentification': inv['BT-29']
      ? [defined({ 'cbc:ID': inv['BT-29'], 'cbc:ID@schemeID': inv['BT-29-1'] })]
      : undefined,
    'cac:PartyName': inv['BT-28'] ? { 'cbc:Name': inv['BT-28'] } : undefined,
    'cac:PostalAddress': defined({
      'cbc:StreetName': inv['BT-35'],
      'cbc:AdditionalStreetName': inv['BT-36'],
      'cbc:CityName': inv['BT-37'],
      'cbc:PostalZone': inv['BT-38'],
      'cbc:CountrySubentity': inv['BT-39'],
      'cac:AddressLine': inv['BT-162'] ? { 'cbc:Line': inv['BT-162'] } : undefined,
      'cac:Country': { 'cbc:IdentificationCode': inv['BT-40'] },
    }),
    'cac:PartyTaxScheme': sellerTax.length ? sellerTax : undefined,
    'cac:PartyLegalEntity': defined({
      'cbc:RegistrationName': inv['BT-27'],
      'cbc:CompanyID': inv['BT-30'],
      'cbc:CompanyID@schemeID': inv['BT-30'] ? inv['BT-30-1'] : undefined,
      'cbc:CompanyLegalForm': inv['BT-33'],
    }),
    'cac:Contact':
      inv['BT-41'] || inv['BT-42'] || inv['BT-43']
        ? defined({
            'cbc:Name': inv['BT-41'],
            'cbc:Telephone': inv['BT-42'],
            'cbc:ElectronicMail': inv['BT-43'],
          })
        : undefined,
  });
  const buyer = defined({
    ...(inv['BT-49']
      ? { 'cbc:EndpointID': inv['BT-49'], 'cbc:EndpointID@schemeID': inv['BT-49-1'] ?? 'EM' }
      : {}),
    'cac:PartyIdentification': inv['BT-46']
      ? defined({ 'cbc:ID': inv['BT-46'], 'cbc:ID@schemeID': inv['BT-46-1'] })
      : undefined,
    'cac:PartyName': inv['BT-45'] ? { 'cbc:Name': inv['BT-45'] } : undefined,
    'cac:PostalAddress': defined({
      'cbc:StreetName': inv['BT-50'],
      'cbc:AdditionalStreetName': inv['BT-51'],
      'cbc:CityName': inv['BT-52'],
      'cbc:PostalZone': inv['BT-53'],
      'cbc:CountrySubentity': inv['BT-54'],
      'cac:AddressLine': inv['BT-163'] ? { 'cbc:Line': inv['BT-163'] } : undefined,
      'cac:Country': { 'cbc:IdentificationCode': inv['BT-55'] },
    }),
    'cac:PartyTaxScheme': inv['BT-48']
      ? { 'cbc:CompanyID': inv['BT-48'], 'cac:TaxScheme': { 'cbc:ID': 'VAT' } }
      : undefined,
    'cac:PartyLegalEntity': defined({
      'cbc:RegistrationName': inv['BT-44'],
      'cbc:CompanyID': inv['BT-47'],
      'cbc:CompanyID@schemeID': inv['BT-47'] ? inv['BT-47-1'] : undefined,
    }),
    'cac:Contact':
      inv['BT-56'] || inv['BT-57'] || inv['BT-58']
        ? defined({
            'cbc:Name': inv['BT-56'],
            'cbc:Telephone': inv['BT-57'],
            'cbc:ElectronicMail': inv['BT-58'],
          })
        : undefined,
  });

  // ── Delivery ────────────────────────────────────────────────────────────
  const hasDeliveryAddress = [
    inv['BT-75'],
    inv['BT-76'],
    inv['BT-77'],
    inv['BT-78'],
    inv['BT-80'],
  ].some(Boolean);
  const delivery =
    inv['BT-70'] || inv['BT-72'] || hasDeliveryAddress
      ? defined({
          'cbc:ActualDeliveryDate': inv['BT-72'],
          'cac:DeliveryLocation': hasDeliveryAddress
            ? {
                'cac:Address': defined({
                  'cbc:StreetName': inv['BT-75'],
                  'cbc:AdditionalStreetName': inv['BT-76'],
                  'cbc:CityName': inv['BT-77'],
                  'cbc:PostalZone': inv['BT-78'],
                  'cbc:CountrySubentity': inv['BT-79'],
                  'cac:AddressLine': inv['BT-165'] ? { 'cbc:Line': inv['BT-165'] } : undefined,
                  'cac:Country': { 'cbc:IdentificationCode': inv['BT-80'] ?? inv['BT-55'] },
                }),
              }
            : undefined,
          'cac:DeliveryParty': inv['BT-70']
            ? { 'cac:PartyName': { 'cbc:Name': inv['BT-70'] } }
            : undefined,
        })
      : undefined;

  // ── Payment ──────────────────────────────────────────────────────────────
  const accounts = inv['BG-17'] ?? [];
  const paymentMeans = inv['BT-81']
    ? (accounts.length ? accounts : [undefined]).map((acc) =>
        defined({
          'cbc:PaymentMeansCode': inv['BT-81'],
          'cbc:PaymentMeansCode@name': inv['BT-82'],
          'cbc:PaymentID': inv['BT-83'],
          'cac:PayeeFinancialAccount': acc
            ? defined({
                'cbc:ID': acc['BT-84'],
                'cbc:Name': acc['BT-85'],
                'cac:FinancialInstitutionBranch': acc['BT-86']
                  ? { 'cbc:ID': acc['BT-86'] }
                  : undefined,
              })
            : undefined,
        })
      )
    : undefined;

  // ── Supporting documents: references from the contract, files from the step ──
  const documents: SupportingDocument[] = [
    ...(inv['BG-24'] ?? []).map((d) => ({
      id: d['BT-122'],
      description: d['BT-123'],
      uri: d['BT-124'],
    })),
    ...attachments.map((a) => ({
      id: a.filename,
      description: a.description,
      file: { content: a.content, mimeType: a.contentType, filename: a.filename },
    })),
  ];
  const supporting = [
    ...(inv['BG-24'] ?? []).map((d) =>
      defined({
        'cbc:ID': d['BT-122'],
        'cbc:DocumentDescription': d['BT-123'],
        'cac:Attachment': d['BT-124']
          ? { 'cac:ExternalReference': { 'cbc:URI': d['BT-124'] } }
          : undefined,
      })
    ),
    ...attachments.map((a) =>
      defined({
        'cbc:ID': a.filename,
        'cbc:DocumentDescription': a.description,
        'cac:Attachment': {
          'cbc:EmbeddedDocumentBinaryObject': a.content.toString('base64'),
          'cbc:EmbeddedDocumentBinaryObject@mimeCode': a.contentType,
          'cbc:EmbeddedDocumentBinaryObject@filename': a.filename,
        },
      })
    ),
  ];

  if (cii && inv['BG-25'].some((l) => l['BT-148'] !== undefined)) {
    issues.push({
      level: 'info',
      rule: 'MORFIRA-CII-BT148',
      bt: ['BT-148', 'BT-147'],
      message:
        'the gross price (BT-148) is left out in CII — the library maps it wrongly; the net price (BT-146) carries the amount',
      source: 'generator',
    });
  }

  const taxCategory = (category: string, rate: number) => ({
    'cbc:ID': category,
    'cbc:Percent': num(rate),
    'cac:TaxScheme': { 'cbc:ID': 'VAT' },
  });

  const body = defined({
    'cbc:ID': inv['BT-1'],
    'cbc:IssueDate': inv['BT-2'],
    'cbc:DueDate': inv['BT-9'],
    'cbc:InvoiceTypeCode': inv['BT-3'],
    'cbc:Note': noteOut.length ? noteOut : undefined,
    'x-cii:SubjectCode': subjectCode,
    'cbc:TaxPointDate': inv['BT-7'],
    'cbc:DocumentCurrencyCode': cur,
    'cbc:BuyerReference': inv['BT-10'],
    'cac:InvoicePeriod':
      inv['BT-73'] || inv['BT-74']
        ? defined({ 'cbc:StartDate': inv['BT-73'], 'cbc:EndDate': inv['BT-74'] })
        : undefined,
    'cac:OrderReference': inv['BT-13'] ? { 'cbc:ID': inv['BT-13'] } : undefined,
    'cac:BillingReference': preceding.length
      ? preceding.map((p) => ({
          'cac:InvoiceDocumentReference': defined({
            'cbc:ID': p['BT-25'],
            'cbc:IssueDate': p['BT-26'],
          }),
        }))
      : undefined,
    'cac:ContractDocumentReference': inv['BT-12'] ? { 'cbc:ID': inv['BT-12'] } : undefined,
    'cac:AdditionalDocumentReference': supporting.length && !cii ? supporting : undefined,
    'cac:ProjectReference': inv['BT-11'] ? { 'cbc:ID': inv['BT-11'] } : undefined,
    'cac:AccountingSupplierParty': { 'cac:Party': seller },
    'cac:AccountingCustomerParty': { 'cac:Party': buyer },
    'cac:Delivery': delivery,
    'cac:PaymentMeans': paymentMeans,
    'cac:PaymentTerms': inv['BT-20'] ? { 'cbc:Note': inv['BT-20'] } : undefined,
    'cac:AllowanceCharge': totals.allowanceCharges.length
      ? totals.allowanceCharges.map((ac) =>
          defined({
            'cbc:ChargeIndicator': ac.charge ? 'true' : 'false',
            'cbc:AllowanceChargeReasonCode': ac.reasonCode,
            'cbc:AllowanceChargeReason': ac.reason,
            'cbc:MultiplierFactorNumeric': ac.percent !== undefined ? num(ac.percent) : undefined,
            ...amount('cbc:Amount', ac.amount),
            ...(ac.base !== undefined ? amount('cbc:BaseAmount', ac.base) : {}),
            'cac:TaxCategory': taxCategory(ac.category, ac.rate),
          })
        )
      : undefined,
    'cac:TaxTotal': [
      {
        ...amount('cbc:TaxAmount', totals.tax),
        'cac:TaxSubtotal': totals.breakdown.map((b) => ({
          ...amount('cbc:TaxableAmount', b.taxable),
          ...amount('cbc:TaxAmount', b.tax),
          'cac:TaxCategory': defined({
            'cbc:ID': b.category,
            'cbc:Percent': num(b.rate),
            'cbc:TaxExemptionReasonCode': b.reasonCode,
            'cbc:TaxExemptionReason': b.reasonText,
            'cac:TaxScheme': { 'cbc:ID': 'VAT' },
          }),
        })),
      },
    ],
    'cac:LegalMonetaryTotal': {
      ...amount('cbc:LineExtensionAmount', totals.lineTotal),
      ...amount('cbc:TaxExclusiveAmount', totals.taxExclusive),
      ...amount('cbc:TaxInclusiveAmount', totals.taxInclusive),
      ...(totals.allowanceTotal ? amount('cbc:AllowanceTotalAmount', totals.allowanceTotal) : {}),
      ...(totals.chargeTotal ? amount('cbc:ChargeTotalAmount', totals.chargeTotal) : {}),
      ...(totals.prepaid ? amount('cbc:PrepaidAmount', totals.prepaid) : {}),
      ...amount('cbc:PayableAmount', totals.payable),
    },
    'cac:InvoiceLine': totals.lines.map(({ line: l, net, rate }) =>
      defined({
        'cbc:ID': l['BT-126'],
        'cbc:Note': l['BT-127'],
        'cbc:InvoicedQuantity': num(l['BT-129']),
        'cbc:InvoicedQuantity@unitCode': l['BT-130'],
        ...amount('cbc:LineExtensionAmount', net),
        'cbc:AccountingCost': l['BT-133'],
        'cac:InvoicePeriod':
          l['BT-134'] || l['BT-135']
            ? defined({ 'cbc:StartDate': l['BT-134'], 'cbc:EndDate': l['BT-135'] })
            : undefined,
        'cac:OrderLineReference': l['BT-132'] ? { 'cbc:LineID': l['BT-132'] } : undefined,
        'cac:Item': defined({
          'cbc:Description': l['BT-154'],
          'cbc:Name': l['BT-153'],
          'cac:BuyersItemIdentification': l['BT-156'] ? { 'cbc:ID': l['BT-156'] } : undefined,
          'cac:SellersItemIdentification': l['BT-155'] ? { 'cbc:ID': l['BT-155'] } : undefined,
          'cac:ClassifiedTaxCategory': taxCategory(l['BT-151'], rate),
          'cac:AdditionalItemProperty': l['BG-32']?.length
            ? l['BG-32'].map((p) => ({ 'cbc:Name': p['BT-160'], 'cbc:Value': p['BT-161'] }))
            : undefined,
        }),
        'cac:Price': defined({
          'cbc:PriceAmount': num(l['BT-146']),
          'cbc:PriceAmount@currencyID': cur,
          'cbc:BaseQuantity': l['BT-149'] !== undefined ? num(l['BT-149']) : undefined,
          'cbc:BaseQuantity@unitCode':
            l['BT-149'] !== undefined ? (l['BT-150'] ?? l['BT-130']) : undefined,
          'cac:AllowanceCharge':
            l['BT-148'] !== undefined && !cii
              ? {
                  'cbc:ChargeIndicator': 'false',
                  'cbc:Amount': num(l['BT-148'] - l['BT-146']),
                  'cbc:Amount@currencyID': cur,
                  'cbc:BaseAmount': num(l['BT-148']),
                  'cbc:BaseAmount@currencyID': cur,
                }
              : undefined,
        }),
      })
    ),
  });

  // The double cast is deliberate: the library's types carry code lists as string unions
  // (currencies, units, schemes). Checking happens at runtime — the library validates its
  // input format itself (ajv), and the codes come from the contract, not from this file.
  return {
    invoice: { 'ubl:Invoice': body } as unknown as Invoice,
    issues,
    ...(cii && (documents.length || inv['BT-11'] || inv['BT-13'])
      ? {
          postProcessor: ciiAgreementAdditions({
            documents,
            buyerOrder: inv['BT-13'],
            project: inv['BT-11'],
          }),
        }
      : {}),
  };
}

interface SupportingDocument {
  id: string;
  description?: string | undefined;
  uri?: string | undefined;
  file?: { content: Buffer; mimeType: string; filename: string };
}

/** The tree that the library passes around before writing the CII (attributes as `name@attr`). */
type CiiTree = Record<string, unknown>;
export type CiiPostProcessor = (data: unknown) => Promise<void>;

/**
 * Order of the children of `ram:ApplicableHeaderTradeAgreement` (CII D16B,
 * `HeaderTradeAgreementType`). The schema checks it — an appended element would be invalid.
 */
const AGREEMENT_ORDER = [
  'ram:BuyerReference',
  'ram:SellerTradeParty',
  'ram:BuyerTradeParty',
  'ram:SalesAgentTradeParty',
  'ram:BuyerTaxRepresentativeTradeParty',
  'ram:SellerTaxRepresentativeTradeParty',
  'ram:ProductEndUserTradeParty',
  'ram:ApplicableTradeDeliveryTerms',
  'ram:SellerOrderReferencedDocument',
  'ram:BuyerOrderReferencedDocument',
  'ram:QuotationReferencedDocument',
  'ram:OrderResponseReferencedDocument',
  'ram:ContractReferencedDocument',
  'ram:DemandForecastReferencedDocument',
  'ram:SupplyInstructionReferencedDocument',
  'ram:PromotionalDealReferencedDocument',
  'ram:PriceListReferencedDocument',
  'ram:AdditionalReferencedDocument',
  'ram:RequisitionerReferencedDocument',
  'ram:BuyerAgentTradeParty',
  'ram:PurchaseConditionsReferencedDocument',
  'ram:SpecifiedProcuringProject',
  'ram:UltimateCustomerOrderReferencedDocument',
];

export interface AgreementAdditions {
  /** BG-24 — in every CII format, the library always loses it. */
  documents: SupportingDocument[];
  /** BT-13 and BT-11 — the library only writes them in full CII, not in Factur-X EN 16931. */
  buyerOrder?: string | undefined;
  project?: string | undefined;
}

/**
 * Adds to `ram:ApplicableHeaderTradeAgreement` what the library drops (ADR 0318/0319):
 * - **BG-24** as `ram:AdditionalReferencedDocument` with `TypeCode` 916 ("Referenzpapier" (reference paper) — the
 *   binding of EN 16931 to CII for supporting documents; 50 and 130 mean BT-17/BT-18);
 * - **BT-13** (`BuyerOrderReferencedDocument`) and **BT-11** (`SpecifiedProcuringProject`, `ID` and
 *   `Name` as in full CII) — only if the library did not write them itself.
 * Both were found by the return path via the reader (phase 3): what the generator writes, the reader must
 * get back.
 */
export function ciiAgreementAdditions(add: AgreementAdditions): CiiPostProcessor {
  return async (data) => {
    const cii = data as CiiTree;
    const agreement = (
      (cii['rsm:CrossIndustryInvoice'] as CiiTree | undefined)?.[
        'rsm:SupplyChainTradeTransaction'
      ] as CiiTree | undefined
    )?.['ram:ApplicableHeaderTradeAgreement'] as CiiTree | undefined;
    if (!agreement) throw new Error('CII without ApplicableHeaderTradeAgreement');
    if (add.documents.length) {
      agreement['ram:AdditionalReferencedDocument'] = add.documents.map((d) =>
        defined({
          'ram:IssuerAssignedID': d.id,
          'ram:URIID': d.uri,
          'ram:TypeCode': '916',
          'ram:Name': d.description,
          ...(d.file
            ? {
                'ram:AttachmentBinaryObject': d.file.content.toString('base64'),
                'ram:AttachmentBinaryObject@mimeCode': d.file.mimeType,
                'ram:AttachmentBinaryObject@filename': d.file.filename,
              }
            : {}),
        })
      );
    }
    if (add.buyerOrder && !agreement['ram:BuyerOrderReferencedDocument']) {
      agreement['ram:BuyerOrderReferencedDocument'] = { 'ram:IssuerAssignedID': add.buyerOrder };
    }
    if (add.project && !agreement['ram:SpecifiedProcuringProject']) {
      agreement['ram:SpecifiedProcuringProject'] = {
        'ram:ID': add.project,
        'ram:Name': add.project,
      };
    }
    // Reorder instead of append: the order of the keys is the order in the XML.
    // Attributes (`name@attr`) travel with their element; unknown ones stay at the back in their order.
    const rank = (k: string) => {
      const i = AGREEMENT_ORDER.indexOf(k.split('@')[0]!);
      return i < 0 ? AGREEMENT_ORDER.length : i;
    };
    const keys = Object.keys(agreement);
    const ordered = keys
      .map((k, i) => ({ k, i }))
      .sort((a, b) => rank(a.k) - rank(b.k) || a.i - b.i);
    const rebuilt: CiiTree = {};
    for (const { k } of ordered) rebuilt[k] = agreement[k];
    for (const k of keys) delete agreement[k];
    Object.assign(agreement, rebuilt);
  };
}
