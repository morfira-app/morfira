import type { XNode, XReader } from './xml.js';
import { put, putRepeated, type BtObject } from './bt.js';

/**
 * CII (UN/CEFACT Cross Industry Invoice D16B) → BT keys, per the syntax binding of EN 16931.
 * The same keys as the generator's contract (ADR 0315), extended by everything a
 * received invoice may additionally carry: totals (BG-22), the full tax breakdown (BG-23),
 * allowances and charges per line (BG-27/28), card and direct debit (BG-18/19) and more.
 */

/** CII (UNTDID 2475) → EN 16931 (UNTDID 2005): Rechnungs-, Liefer-, Zahlungsdatum. */
const TAX_POINT_CODE: Record<string, string> = { '5': '3', '29': '35', '72': '432' };

/** `102` = `YYYYMMDD`; EN 16931 does not prescribe other formats — then the text stays. */
function cDate(r: XReader, node: XNode | undefined, ...path: string[]): string | undefined {
  const target = r.one(node, ...path, 'DateTimeString') ?? r.one(node, ...path, 'DateString');
  const raw = r.text(target);
  if (!raw) return undefined;
  return /^\d{8}$/.test(raw) ? `${raw.slice(0, 4)}-${raw.slice(4, 6)}-${raw.slice(6, 8)}` : raw;
}

function address(
  r: XReader,
  a: XNode | undefined,
  keys: [string, string, string, string, string, string, string]
): BtObject {
  const [line1, line2, line3, city, zip, sub, country] = keys;
  const o: BtObject = {};
  put(o, line1, r.text(a, 'LineOne'));
  put(o, line2, r.text(a, 'LineTwo'));
  put(o, line3, r.text(a, 'LineThree'));
  put(o, city, r.text(a, 'CityName'));
  put(o, zip, r.text(a, 'PostcodeCode'));
  put(o, sub, r.text(a, 'CountrySubDivisionName'));
  put(o, country, r.text(a, 'CountryID'));
  return o;
}

function party(r: XReader, p: XNode | undefined, side: 'seller' | 'buyer'): BtObject {
  const k =
    side === 'seller'
      ? {
          name: 'BT-27',
          trading: 'BT-28',
          id: 'BT-29',
          legal: 'BT-30',
          vat: 'BT-31',
          tax: 'BT-32',
          form: 'BT-33',
          uri: 'BT-34',
          addr: ['BT-35', 'BT-36', 'BT-162', 'BT-37', 'BT-38', 'BT-39', 'BT-40'],
          contact: ['BT-41', 'BT-42', 'BT-43'],
        }
      : {
          name: 'BT-44',
          trading: 'BT-45',
          id: 'BT-46',
          legal: 'BT-47',
          vat: 'BT-48',
          tax: undefined,
          form: undefined,
          uri: 'BT-49',
          addr: ['BT-50', 'BT-51', 'BT-163', 'BT-52', 'BT-53', 'BT-54', 'BT-55'],
          contact: ['BT-56', 'BT-57', 'BT-58'],
        };
  const o: BtObject = {};
  put(o, k.name, r.text(p, 'Name'));
  put(o, k.form, r.text(p, 'Description'));
  // Identifiers: `GlobalID` (with scheme) first, then `ID` (without) — the standard allows several.
  putRepeated(o, k.id, [
    ...r.all(p, 'GlobalID').map((g) => ({ value: r.text(g), scheme: r.attr(g, 'schemeID') })),
    ...r.all(p, 'ID').map((g) => ({ value: r.text(g) })),
  ]);
  const legal = r.one(p, 'SpecifiedLegalOrganization');
  const legalId = r.one(legal, 'ID');
  put(o, k.legal, r.text(legalId));
  put(o, `${k.legal}-1`, r.attr(legalId, 'schemeID'));
  put(o, k.trading, r.text(legal, 'TradingBusinessName'));
  const contact = r.one(p, 'DefinedTradeContact');
  put(o, k.contact[0], r.text(contact, 'PersonName') ?? r.text(contact, 'DepartmentName'));
  put(o, k.contact[1], r.text(contact, 'TelephoneUniversalCommunication', 'CompleteNumber'));
  put(o, k.contact[2], r.text(contact, 'EmailURIUniversalCommunication', 'URIID'));
  Object.assign(o, address(r, r.one(p, 'PostalTradeAddress'), k.addr as never));
  const uri = r.one(p, 'URIUniversalCommunication', 'URIID');
  put(o, k.uri, r.text(uri));
  put(o, `${k.uri}-1`, r.attr(uri, 'schemeID'));
  for (const reg of r.all(p, 'SpecifiedTaxRegistration', 'ID')) {
    const scheme = r.attr(reg, 'schemeID');
    if (scheme === 'VA') put(o, k.vat, r.text(reg));
    else if (scheme === 'FC' && k.tax) put(o, k.tax, r.text(reg));
  }
  return o;
}

function allowanceCharges(
  r: XReader,
  nodes: XNode[],
  level: 'header' | 'line'
): { allowances: BtObject[]; charges: BtObject[] } {
  const allowances: BtObject[] = [];
  const charges: BtObject[] = [];
  for (const ac of nodes) {
    const charge = r.text(ac, 'ChargeIndicator', 'Indicator') === 'true';
    const k =
      level === 'header'
        ? charge
          ? ['BT-99', 'BT-100', 'BT-101', 'BT-102', 'BT-103', 'BT-104', 'BT-105']
          : ['BT-92', 'BT-93', 'BT-94', 'BT-95', 'BT-96', 'BT-97', 'BT-98']
        : charge
          ? ['BT-141', 'BT-142', 'BT-143', undefined, undefined, 'BT-144', 'BT-145']
          : ['BT-136', 'BT-137', 'BT-138', undefined, undefined, 'BT-139', 'BT-140'];
    const o: BtObject = {};
    put(o, k[0], r.text(ac, 'ActualAmount'));
    put(o, k[1], r.text(ac, 'BasisAmount'));
    put(o, k[2], r.text(ac, 'CalculationPercent'));
    if (level === 'header') {
      r.touch(ac, 'CategoryTradeTax', 'TypeCode');
      put(o, k[3], r.text(ac, 'CategoryTradeTax', 'CategoryCode'));
      put(o, k[4], r.text(ac, 'CategoryTradeTax', 'RateApplicablePercent'));
    }
    put(o, k[5], r.text(ac, 'Reason'));
    put(o, k[6], r.text(ac, 'ReasonCode'));
    (charge ? charges : allowances).push(o);
  }
  return { allowances, charges };
}

function line(r: XReader, li: XNode): BtObject {
  const o: BtObject = {};
  const doc = r.one(li, 'AssociatedDocumentLineDocument');
  put(o, 'BT-126', r.text(doc, 'LineID'));
  // Several notes per line become one text; the standard has no subject at line level.
  r.touch(doc, 'IncludedNote', 'SubjectCode');
  put(
    o,
    'BT-127',
    r
      .all(doc, 'IncludedNote', 'Content')
      .map((c) => r.text(c))
      .filter(Boolean)
      .join('\n') || undefined
  );

  const product = r.one(li, 'SpecifiedTradeProduct');
  const global = r.one(product, 'GlobalID');
  put(o, 'BT-157', r.text(global));
  put(o, 'BT-157-1', r.attr(global, 'schemeID'));
  put(o, 'BT-155', r.text(product, 'SellerAssignedID'));
  put(o, 'BT-156', r.text(product, 'BuyerAssignedID'));
  put(o, 'BT-153', r.text(product, 'Name'));
  put(o, 'BT-154', r.text(product, 'Description'));
  const props = r.all(product, 'ApplicableProductCharacteristic').map((c) => {
    const p: BtObject = {};
    put(p, 'BT-160', r.text(c, 'Description'));
    put(p, 'BT-161', r.text(c, 'Value'));
    return p;
  });
  if (props.length) o['BG-32'] = props;
  putRepeated(
    o,
    'BT-158',
    r
      .all(product, 'DesignatedProductClassification', 'ClassCode')
      .map((c) => ({ value: r.text(c), scheme: r.attr(c, 'listID') }))
  );
  put(o, 'BT-159', r.text(product, 'OriginTradeCountry', 'ID'));

  const agreement = r.one(li, 'SpecifiedLineTradeAgreement');
  put(o, 'BT-132', r.text(agreement, 'BuyerOrderReferencedDocument', 'LineID'));
  const gross = r.one(agreement, 'GrossPriceProductTradePrice');
  put(o, 'BT-148', r.text(gross, 'ChargeAmount'));
  put(o, 'BT-147', r.text(gross, 'AppliedTradeAllowanceCharge', 'ActualAmount'));
  r.touch(gross, 'AppliedTradeAllowanceCharge', 'ChargeIndicator', 'Indicator');
  const net = r.one(agreement, 'NetPriceProductTradePrice');
  put(o, 'BT-146', r.text(net, 'ChargeAmount'));
  const basis = r.one(net, 'BasisQuantity') ?? r.one(gross, 'BasisQuantity');
  put(o, 'BT-149', r.text(basis));
  put(o, 'BT-150', r.attr(basis, 'unitCode'));
  r.touch(gross, 'BasisQuantity');

  const qty = r.one(li, 'SpecifiedLineTradeDelivery', 'BilledQuantity');
  put(o, 'BT-129', r.text(qty));
  put(o, 'BT-130', r.attr(qty, 'unitCode'));

  const settlement = r.one(li, 'SpecifiedLineTradeSettlement');
  const tax = r.one(settlement, 'ApplicableTradeTax');
  r.touch(tax, 'TypeCode');
  put(o, 'BT-151', r.text(tax, 'CategoryCode'));
  put(o, 'BT-152', r.text(tax, 'RateApplicablePercent'));
  put(o, 'BT-134', cDate(r, settlement, 'BillingSpecifiedPeriod', 'StartDateTime'));
  put(o, 'BT-135', cDate(r, settlement, 'BillingSpecifiedPeriod', 'EndDateTime'));
  const { allowances, charges } = allowanceCharges(
    r,
    r.all(settlement, 'SpecifiedTradeAllowanceCharge'),
    'line'
  );
  if (allowances.length) o['BG-27'] = allowances;
  if (charges.length) o['BG-28'] = charges;
  put(
    o,
    'BT-131',
    r.text(settlement, 'SpecifiedTradeSettlementLineMonetarySummation', 'LineTotalAmount')
  );
  put(o, 'BT-133', r.text(settlement, 'ReceivableSpecifiedTradeAccountingAccount', 'ID'));
  const objectRef = r.one(settlement, 'AdditionalReferencedDocument');
  put(o, 'BT-128', r.text(objectRef, 'IssuerAssignedID'));
  put(o, 'BT-128-1', r.text(objectRef, 'ReferenceTypeCode'));
  r.touch(objectRef, 'TypeCode');
  return o;
}

export function readCii(r: XReader, root: XNode): BtObject {
  const o: BtObject = {};
  const ctx = r.one(root, 'ExchangedDocumentContext');
  put(o, 'BT-23', r.text(ctx, 'BusinessProcessSpecifiedDocumentContextParameter', 'ID'));
  put(o, 'BT-24', r.text(ctx, 'GuidelineSpecifiedDocumentContextParameter', 'ID'));

  const doc = r.one(root, 'ExchangedDocument');
  put(o, 'BT-1', r.text(doc, 'ID'));
  r.touch(doc, 'Name'); // "RECHNUNG" (invoice) — the document name is not a term of the standard
  put(o, 'BT-3', r.text(doc, 'TypeCode'));
  put(o, 'BT-2', cDate(r, doc, 'IssueDateTime'));
  const notes = r.all(doc, 'IncludedNote').map((n) => {
    const note: BtObject = {};
    put(note, 'BT-21', r.text(n, 'SubjectCode'));
    put(note, 'BT-22', r.text(n, 'Content'));
    return note;
  });
  if (notes.length) o['BG-1'] = notes;

  const tx = r.one(root, 'SupplyChainTradeTransaction');
  const agreement = r.one(tx, 'ApplicableHeaderTradeAgreement');
  put(o, 'BT-10', r.text(agreement, 'BuyerReference'));
  Object.assign(o, party(r, r.one(agreement, 'SellerTradeParty'), 'seller'));
  Object.assign(o, party(r, r.one(agreement, 'BuyerTradeParty'), 'buyer'));
  const rep = r.one(agreement, 'SellerTaxRepresentativeTradeParty');
  if (rep) {
    put(o, 'BT-62', r.text(rep, 'Name'));
    put(o, 'BT-63', r.text(rep, 'SpecifiedTaxRegistration', 'ID'));
    Object.assign(
      o,
      address(r, r.one(rep, 'PostalTradeAddress'), [
        'BT-64',
        'BT-65',
        'BT-164',
        'BT-66',
        'BT-67',
        'BT-68',
        'BT-69',
      ])
    );
  }
  put(o, 'BT-14', r.text(agreement, 'SellerOrderReferencedDocument', 'IssuerAssignedID'));
  put(o, 'BT-13', r.text(agreement, 'BuyerOrderReferencedDocument', 'IssuerAssignedID'));
  put(o, 'BT-12', r.text(agreement, 'ContractReferencedDocument', 'IssuerAssignedID'));
  const supporting: BtObject[] = [];
  for (const d of r.all(agreement, 'AdditionalReferencedDocument')) {
    const type = r.text(d, 'TypeCode');
    if (type === '50') {
      put(o, 'BT-17', r.text(d, 'IssuerAssignedID'));
    } else if (type === '130') {
      put(o, 'BT-18', r.text(d, 'IssuerAssignedID'));
      put(o, 'BT-18-1', r.text(d, 'ReferenceTypeCode'));
    } else {
      const s: BtObject = {};
      put(s, 'BT-122', r.text(d, 'IssuerAssignedID'));
      put(s, 'BT-123', r.text(d, 'Name'));
      put(s, 'BT-124', r.text(d, 'URIID'));
      const bin = r.one(d, 'AttachmentBinaryObject');
      if (bin) {
        put(s, 'BT-125', r.text(bin));
        put(s, 'BT-125-1', r.attr(bin, 'mimeCode'));
        put(s, 'BT-125-2', r.attr(bin, 'filename'));
      }
      supporting.push(s);
    }
  }
  if (supporting.length) o['BG-24'] = supporting;
  put(o, 'BT-11', r.text(agreement, 'SpecifiedProcuringProject', 'ID'));
  r.touch(agreement, 'SpecifiedProcuringProject', 'Name');

  const delivery = r.one(tx, 'ApplicableHeaderTradeDelivery');
  const shipTo = r.one(delivery, 'ShipToTradeParty');
  put(o, 'BT-70', r.text(shipTo, 'Name'));
  const shipId = r.one(shipTo, 'GlobalID') ?? r.one(shipTo, 'ID');
  put(o, 'BT-71', r.text(shipId));
  put(o, 'BT-71-1', r.attr(shipId, 'schemeID'));
  Object.assign(
    o,
    address(r, r.one(shipTo, 'PostalTradeAddress'), [
      'BT-75',
      'BT-76',
      'BT-165',
      'BT-77',
      'BT-78',
      'BT-79',
      'BT-80',
    ])
  );
  put(o, 'BT-72', cDate(r, delivery, 'ActualDeliverySupplyChainEvent', 'OccurrenceDateTime'));
  put(o, 'BT-16', r.text(delivery, 'DespatchAdviceReferencedDocument', 'IssuerAssignedID'));
  put(o, 'BT-15', r.text(delivery, 'ReceivingAdviceReferencedDocument', 'IssuerAssignedID'));

  const s = r.one(tx, 'ApplicableHeaderTradeSettlement');
  put(o, 'BT-90', r.text(s, 'CreditorReferenceID'));
  put(o, 'BT-83', r.text(s, 'PaymentReference'));
  put(o, 'BT-6', r.text(s, 'TaxCurrencyCode'));
  put(o, 'BT-5', r.text(s, 'InvoiceCurrencyCode'));
  const payee = r.one(s, 'PayeeTradeParty');
  if (payee) {
    put(o, 'BT-59', r.text(payee, 'Name'));
    const pid = r.one(payee, 'GlobalID') ?? r.one(payee, 'ID');
    put(o, 'BT-60', r.text(pid));
    put(o, 'BT-60-1', r.attr(pid, 'schemeID'));
    const lid = r.one(payee, 'SpecifiedLegalOrganization', 'ID');
    put(o, 'BT-61', r.text(lid));
    put(o, 'BT-61-1', r.attr(lid, 'schemeID'));
  }
  const means = r.all(s, 'SpecifiedTradeSettlementPaymentMeans');
  const accounts: BtObject[] = [];
  for (const m of means) {
    put(o, 'BT-81', r.text(m, 'TypeCode'));
    put(o, 'BT-82', r.text(m, 'Information'));
    const card = r.one(m, 'ApplicableTradeSettlementFinancialCard');
    put(o, 'BT-87', r.text(card, 'ID'));
    put(o, 'BT-88', r.text(card, 'CardholderName'));
    put(o, 'BT-91', r.text(m, 'PayerPartyDebtorFinancialAccount', 'IBANID'));
    for (const acc of r.all(m, 'PayeePartyCreditorFinancialAccount')) {
      const a: BtObject = {};
      put(a, 'BT-84', r.text(acc, 'IBANID') ?? r.text(acc, 'ProprietaryID'));
      put(a, 'BT-85', r.text(acc, 'AccountName'));
      put(a, 'BT-86', r.text(m, 'PayeeSpecifiedCreditorFinancialInstitution', 'BICID'));
      accounts.push(a);
    }
  }
  if (accounts.length) o['BG-17'] = accounts;

  const breakdown = r.all(s, 'ApplicableTradeTax').map((t) => {
    const b: BtObject = {};
    r.touch(t, 'TypeCode');
    put(b, 'BT-116', r.text(t, 'BasisAmount'));
    put(b, 'BT-117', r.text(t, 'CalculatedAmount'));
    put(b, 'BT-118', r.text(t, 'CategoryCode'));
    put(b, 'BT-119', r.text(t, 'RateApplicablePercent'));
    put(b, 'BT-120', r.text(t, 'ExemptionReason'));
    put(b, 'BT-121', r.text(t, 'ExemptionReasonCode'));
    // BT-8 names the codes of UNTDID 2005; CII writes the same meaning in UNTDID 2475.
    const due = r.text(t, 'DueDateTypeCode');
    put(o, 'BT-8', due ? (TAX_POINT_CODE[due] ?? due) : undefined);
    put(o, 'BT-7', cDate(r, t, 'TaxPointDate'));
    return b;
  });
  if (breakdown.length) o['BG-23'] = breakdown;
  put(o, 'BT-73', cDate(r, s, 'BillingSpecifiedPeriod', 'StartDateTime'));
  put(o, 'BT-74', cDate(r, s, 'BillingSpecifiedPeriod', 'EndDateTime'));
  const { allowances, charges } = allowanceCharges(
    r,
    r.all(s, 'SpecifiedTradeAllowanceCharge'),
    'header'
  );
  if (allowances.length) o['BG-20'] = allowances;
  if (charges.length) o['BG-21'] = charges;
  const terms = r.all(s, 'SpecifiedTradePaymentTerms');
  put(
    o,
    'BT-20',
    terms
      .map((t) => r.text(t, 'Description'))
      .filter(Boolean)
      .join('\n') || undefined
  );
  for (const t of terms) {
    put(o, 'BT-9', cDate(r, t, 'DueDateDateTime'));
    put(o, 'BT-89', r.text(t, 'DirectDebitMandateID'));
  }
  const sum = r.one(s, 'SpecifiedTradeSettlementHeaderMonetarySummation');
  put(o, 'BT-106', r.text(sum, 'LineTotalAmount'));
  put(o, 'BT-108', r.text(sum, 'ChargeTotalAmount'));
  put(o, 'BT-107', r.text(sum, 'AllowanceTotalAmount'));
  put(o, 'BT-109', r.text(sum, 'TaxBasisTotalAmount'));
  // The tax total can appear twice: in invoice currency (BT-110) and in tax currency (BT-111).
  for (const t of r.all(sum, 'TaxTotalAmount')) {
    const cur = r.attr(t, 'currencyID');
    if (o['BT-6'] && cur === o['BT-6'] && cur !== o['BT-5']) put(o, 'BT-111', r.text(t));
    else put(o, 'BT-110', r.text(t));
  }
  put(o, 'BT-114', r.text(sum, 'RoundingAmount'));
  put(o, 'BT-112', r.text(sum, 'GrandTotalAmount'));
  put(o, 'BT-113', r.text(sum, 'TotalPrepaidAmount'));
  put(o, 'BT-115', r.text(sum, 'DuePayableAmount'));
  const preceding = r.all(s, 'InvoiceReferencedDocument').map((d) => {
    const p: BtObject = {};
    put(p, 'BT-25', r.text(d, 'IssuerAssignedID'));
    put(p, 'BT-26', cDate(r, d, 'FormattedIssueDateTime'));
    return p;
  });
  if (preceding.length) o['BG-3'] = preceding;
  put(o, 'BT-19', r.text(s, 'ReceivableSpecifiedTradeAccountingAccount', 'ID'));

  const lines = r.all(tx, 'IncludedSupplyChainTradeLineItem').map((li) => line(r, li));
  if (lines.length) o['BG-25'] = lines;
  return o;
}
