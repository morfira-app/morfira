import type { XNode, XReader } from './xml.js';
import { put, putRepeated, type BtObject } from './bt.js';

/**
 * UBL 2.1 (Invoice and CreditNote) → BT keys, per the syntax binding of EN 16931 — the same
 * keys as `cii.ts`. A credit note is named differently in UBL (`CreditNoteLine`, `CreditedQuantity`,
 * due date under `PaymentMeans`); `kind` says which names apply.
 */

function address(r: XReader, a: XNode | undefined, keys: string[]): BtObject {
  const o: BtObject = {};
  put(o, keys[0], r.text(a, 'StreetName'));
  put(o, keys[1], r.text(a, 'AdditionalStreetName'));
  put(o, keys[2], r.text(a, 'AddressLine', 'Line'));
  put(o, keys[3], r.text(a, 'CityName'));
  put(o, keys[4], r.text(a, 'PostalZone'));
  put(o, keys[5], r.text(a, 'CountrySubentity'));
  put(o, keys[6], r.text(a, 'Country', 'IdentificationCode'));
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
  const endpoint = r.one(p, 'EndpointID');
  put(o, k.uri, r.text(endpoint));
  put(o, `${k.uri}-1`, r.attr(endpoint, 'schemeID'));
  // The creditor ID of the direct debit (BT-90) is an identifier with scheme `SEPA` at the seller
  // or payee; all other identifiers are BT-29 or BT-46.
  const ids = r.all(p, 'PartyIdentification', 'ID');
  for (const id of ids) if (r.attr(id, 'schemeID') === 'SEPA') put(o, 'BT-90', r.text(id));
  putRepeated(
    o,
    k.id,
    ids
      .filter((id) => r.attr(id, 'schemeID') !== 'SEPA')
      .map((id) => ({ value: r.text(id), scheme: r.attr(id, 'schemeID') }))
  );
  put(o, k.trading, r.text(p, 'PartyName', 'Name'));
  Object.assign(o, address(r, r.one(p, 'PostalAddress'), k.addr));
  for (const scheme of r.all(p, 'PartyTaxScheme')) {
    const kind = r.text(scheme, 'TaxScheme', 'ID');
    if (kind === 'VAT') put(o, k.vat, r.text(scheme, 'CompanyID'));
    else if (k.tax) put(o, k.tax, r.text(scheme, 'CompanyID'));
  }
  const legal = r.one(p, 'PartyLegalEntity');
  put(o, k.name, r.text(legal, 'RegistrationName'));
  const legalId = r.one(legal, 'CompanyID');
  put(o, k.legal, r.text(legalId));
  put(o, `${k.legal}-1`, r.attr(legalId, 'schemeID'));
  put(o, k.form, r.text(legal, 'CompanyLegalForm'));
  const contact = r.one(p, 'Contact');
  put(o, k.contact[0], r.text(contact, 'Name'));
  put(o, k.contact[1], r.text(contact, 'Telephone'));
  put(o, k.contact[2], r.text(contact, 'ElectronicMail'));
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
    const charge = r.text(ac, 'ChargeIndicator') === 'true';
    const k =
      level === 'header'
        ? charge
          ? ['BT-99', 'BT-100', 'BT-101', 'BT-102', 'BT-103', 'BT-104', 'BT-105']
          : ['BT-92', 'BT-93', 'BT-94', 'BT-95', 'BT-96', 'BT-97', 'BT-98']
        : charge
          ? ['BT-141', 'BT-142', 'BT-143', undefined, undefined, 'BT-144', 'BT-145']
          : ['BT-136', 'BT-137', 'BT-138', undefined, undefined, 'BT-139', 'BT-140'];
    const o: BtObject = {};
    put(o, k[0], r.text(ac, 'Amount'));
    put(o, k[1], r.text(ac, 'BaseAmount'));
    put(o, k[2], r.text(ac, 'MultiplierFactorNumeric'));
    if (level === 'header') {
      r.touch(ac, 'TaxCategory', 'TaxScheme', 'ID');
      put(o, k[3], r.text(ac, 'TaxCategory', 'ID'));
      put(o, k[4], r.text(ac, 'TaxCategory', 'Percent'));
    }
    put(o, k[5], r.text(ac, 'AllowanceChargeReason'));
    put(o, k[6], r.text(ac, 'AllowanceChargeReasonCode'));
    (charge ? charges : allowances).push(o);
  }
  return { allowances, charges };
}

function line(r: XReader, li: XNode, credit: boolean): BtObject {
  const o: BtObject = {};
  put(o, 'BT-126', r.text(li, 'ID'));
  put(o, 'BT-127', r.text(li, 'Note'));
  const qty = r.one(li, credit ? 'CreditedQuantity' : 'InvoicedQuantity');
  put(o, 'BT-129', r.text(qty));
  put(o, 'BT-130', r.attr(qty, 'unitCode'));
  put(o, 'BT-131', r.text(li, 'LineExtensionAmount'));
  put(o, 'BT-133', r.text(li, 'AccountingCost'));
  put(o, 'BT-134', r.text(li, 'InvoicePeriod', 'StartDate'));
  put(o, 'BT-135', r.text(li, 'InvoicePeriod', 'EndDate'));
  put(o, 'BT-132', r.text(li, 'OrderLineReference', 'LineID'));
  const objectRef = r.one(li, 'DocumentReference');
  const objectId = r.one(objectRef, 'ID');
  put(o, 'BT-128', r.text(objectId));
  put(o, 'BT-128-1', r.attr(objectId, 'schemeID'));
  r.touch(objectRef, 'DocumentTypeCode');
  const { allowances, charges } = allowanceCharges(r, r.all(li, 'AllowanceCharge'), 'line');
  if (allowances.length) o['BG-27'] = allowances;
  if (charges.length) o['BG-28'] = charges;

  const item = r.one(li, 'Item');
  put(o, 'BT-154', r.text(item, 'Description'));
  put(o, 'BT-153', r.text(item, 'Name'));
  put(o, 'BT-156', r.text(item, 'BuyersItemIdentification', 'ID'));
  put(o, 'BT-155', r.text(item, 'SellersItemIdentification', 'ID'));
  const std = r.one(item, 'StandardItemIdentification', 'ID');
  put(o, 'BT-157', r.text(std));
  put(o, 'BT-157-1', r.attr(std, 'schemeID'));
  put(o, 'BT-159', r.text(item, 'OriginCountry', 'IdentificationCode'));
  putRepeated(
    o,
    'BT-158',
    r
      .all(item, 'CommodityClassification', 'ItemClassificationCode')
      .map((c) => ({ value: r.text(c), scheme: r.attr(c, 'listID') }))
  );
  const tax = r.one(item, 'ClassifiedTaxCategory');
  put(o, 'BT-151', r.text(tax, 'ID'));
  put(o, 'BT-152', r.text(tax, 'Percent'));
  r.touch(tax, 'TaxScheme', 'ID');
  const props = r.all(item, 'AdditionalItemProperty').map((c) => {
    const p: BtObject = {};
    put(p, 'BT-160', r.text(c, 'Name'));
    put(p, 'BT-161', r.text(c, 'Value'));
    return p;
  });
  if (props.length) o['BG-32'] = props;

  const price = r.one(li, 'Price');
  put(o, 'BT-146', r.text(price, 'PriceAmount'));
  const base = r.one(price, 'BaseQuantity');
  put(o, 'BT-149', r.text(base));
  put(o, 'BT-150', r.attr(base, 'unitCode'));
  const priceAc = r.one(price, 'AllowanceCharge');
  r.touch(priceAc, 'ChargeIndicator');
  put(o, 'BT-147', r.text(priceAc, 'Amount'));
  put(o, 'BT-148', r.text(priceAc, 'BaseAmount'));
  return o;
}

export function readUbl(r: XReader, root: XNode, kind: 'invoice' | 'credit-note'): BtObject {
  const credit = kind === 'credit-note';
  const o: BtObject = {};
  r.touch(root, 'UBLVersionID');
  put(o, 'BT-24', r.text(root, 'CustomizationID'));
  put(o, 'BT-23', r.text(root, 'ProfileID'));
  put(o, 'BT-1', r.text(root, 'ID'));
  put(o, 'BT-2', r.text(root, 'IssueDate'));
  put(o, 'BT-9', r.text(root, 'DueDate'));
  put(o, 'BT-3', r.text(root, credit ? 'CreditNoteTypeCode' : 'InvoiceTypeCode'));
  // UBL has no dedicated place for a note's subject (BT-21); `#CODE#Text` is customary.
  const notes = r.all(root, 'Note').map((n) => {
    const note: BtObject = {};
    const raw = r.text(n) ?? '';
    const m = /^#([A-Z]{3})#([\s\S]*)$/.exec(raw);
    put(note, 'BT-21', m?.[1]);
    put(note, 'BT-22', m ? m[2] : raw);
    return note;
  });
  if (notes.length) o['BG-1'] = notes;
  put(o, 'BT-7', r.text(root, 'TaxPointDate'));
  put(o, 'BT-5', r.text(root, 'DocumentCurrencyCode'));
  put(o, 'BT-6', r.text(root, 'TaxCurrencyCode'));
  put(o, 'BT-19', r.text(root, 'AccountingCost'));
  put(o, 'BT-10', r.text(root, 'BuyerReference'));
  const period = r.one(root, 'InvoicePeriod');
  put(o, 'BT-73', r.text(period, 'StartDate'));
  put(o, 'BT-74', r.text(period, 'EndDate'));
  put(o, 'BT-8', r.text(period, 'DescriptionCode'));
  put(o, 'BT-13', r.text(root, 'OrderReference', 'ID'));
  put(o, 'BT-14', r.text(root, 'OrderReference', 'SalesOrderID'));
  const preceding = r.all(root, 'BillingReference', 'InvoiceDocumentReference').map((d) => {
    const p: BtObject = {};
    put(p, 'BT-25', r.text(d, 'ID'));
    put(p, 'BT-26', r.text(d, 'IssueDate'));
    return p;
  });
  if (preceding.length) o['BG-3'] = preceding;
  put(o, 'BT-16', r.text(root, 'DespatchDocumentReference', 'ID'));
  put(o, 'BT-15', r.text(root, 'ReceiptDocumentReference', 'ID'));
  put(o, 'BT-17', r.text(root, 'OriginatorDocumentReference', 'ID'));
  put(o, 'BT-12', r.text(root, 'ContractDocumentReference', 'ID'));
  const supporting: BtObject[] = [];
  for (const d of r.all(root, 'AdditionalDocumentReference')) {
    const id = r.one(d, 'ID');
    if (r.text(d, 'DocumentTypeCode') === '130') {
      put(o, 'BT-18', r.text(id));
      put(o, 'BT-18-1', r.attr(id, 'schemeID'));
      continue;
    }
    const s: BtObject = {};
    put(s, 'BT-122', r.text(id));
    put(s, 'BT-123', r.text(d, 'DocumentDescription'));
    put(s, 'BT-124', r.text(d, 'Attachment', 'ExternalReference', 'URI'));
    const bin = r.one(d, 'Attachment', 'EmbeddedDocumentBinaryObject');
    if (bin) {
      put(s, 'BT-125', r.text(bin));
      put(s, 'BT-125-1', r.attr(bin, 'mimeCode'));
      put(s, 'BT-125-2', r.attr(bin, 'filename'));
    }
    supporting.push(s);
  }
  if (supporting.length) o['BG-24'] = supporting;
  put(o, 'BT-11', r.text(root, 'ProjectReference', 'ID'));

  Object.assign(o, party(r, r.one(root, 'AccountingSupplierParty', 'Party'), 'seller'));
  Object.assign(o, party(r, r.one(root, 'AccountingCustomerParty', 'Party'), 'buyer'));
  const payee = r.one(root, 'PayeeParty');
  if (payee) {
    put(o, 'BT-59', r.text(payee, 'PartyName', 'Name'));
    for (const pid of r.all(payee, 'PartyIdentification', 'ID')) {
      if (r.attr(pid, 'schemeID') === 'SEPA') put(o, 'BT-90', r.text(pid));
      else {
        put(o, 'BT-60', r.text(pid));
        put(o, 'BT-60-1', r.attr(pid, 'schemeID'));
      }
    }
    const lid = r.one(payee, 'PartyLegalEntity', 'CompanyID');
    put(o, 'BT-61', r.text(lid));
    put(o, 'BT-61-1', r.attr(lid, 'schemeID'));
  }
  const rep = r.one(root, 'TaxRepresentativeParty');
  if (rep) {
    put(o, 'BT-62', r.text(rep, 'PartyName', 'Name'));
    put(o, 'BT-63', r.text(rep, 'PartyTaxScheme', 'CompanyID'));
    r.touch(rep, 'PartyTaxScheme', 'TaxScheme', 'ID');
    Object.assign(
      o,
      address(r, r.one(rep, 'PostalAddress'), [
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
  const delivery = r.one(root, 'Delivery');
  put(o, 'BT-72', r.text(delivery, 'ActualDeliveryDate'));
  const loc = r.one(delivery, 'DeliveryLocation');
  const locId = r.one(loc, 'ID');
  put(o, 'BT-71', r.text(locId));
  put(o, 'BT-71-1', r.attr(locId, 'schemeID'));
  Object.assign(
    o,
    address(r, r.one(loc, 'Address'), [
      'BT-75',
      'BT-76',
      'BT-165',
      'BT-77',
      'BT-78',
      'BT-79',
      'BT-80',
    ])
  );
  put(o, 'BT-70', r.text(delivery, 'DeliveryParty', 'PartyName', 'Name'));

  const accounts: BtObject[] = [];
  for (const m of r.all(root, 'PaymentMeans')) {
    const code = r.one(m, 'PaymentMeansCode');
    put(o, 'BT-81', r.text(code));
    put(o, 'BT-82', r.attr(code, 'name'));
    put(o, 'BT-83', r.text(m, 'PaymentID'));
    if (credit) put(o, 'BT-9', r.text(m, 'PaymentDueDate'));
    const card = r.one(m, 'CardAccount');
    put(o, 'BT-87', r.text(card, 'PrimaryAccountNumberID'));
    put(o, 'BT-88', r.text(card, 'HolderName'));
    r.touch(card, 'NetworkID');
    const mandate = r.one(m, 'PaymentMandate');
    put(o, 'BT-89', r.text(mandate, 'ID'));
    put(o, 'BT-91', r.text(mandate, 'PayerFinancialAccount', 'ID'));
    for (const acc of r.all(m, 'PayeeFinancialAccount')) {
      const a: BtObject = {};
      put(a, 'BT-84', r.text(acc, 'ID'));
      put(a, 'BT-85', r.text(acc, 'Name'));
      put(a, 'BT-86', r.text(acc, 'FinancialInstitutionBranch', 'ID'));
      accounts.push(a);
    }
  }
  if (accounts.length) o['BG-17'] = accounts;
  put(
    o,
    'BT-20',
    r
      .all(root, 'PaymentTerms')
      .map((t) => r.text(t, 'Note'))
      .filter(Boolean)
      .join('\n') || undefined
  );

  const { allowances, charges } = allowanceCharges(r, r.all(root, 'AllowanceCharge'), 'header');
  if (allowances.length) o['BG-20'] = allowances;
  if (charges.length) o['BG-21'] = charges;

  const breakdown: BtObject[] = [];
  for (const total of r.all(root, 'TaxTotal')) {
    const amount = r.one(total, 'TaxAmount');
    const cur = r.attr(amount, 'currencyID');
    if (o['BT-6'] && cur === o['BT-6'] && cur !== o['BT-5']) put(o, 'BT-111', r.text(amount));
    else put(o, 'BT-110', r.text(amount));
    for (const sub of r.all(total, 'TaxSubtotal')) {
      const b: BtObject = {};
      put(b, 'BT-116', r.text(sub, 'TaxableAmount'));
      put(b, 'BT-117', r.text(sub, 'TaxAmount'));
      const cat = r.one(sub, 'TaxCategory');
      put(b, 'BT-118', r.text(cat, 'ID'));
      put(b, 'BT-119', r.text(cat, 'Percent'));
      put(b, 'BT-121', r.text(cat, 'TaxExemptionReasonCode'));
      put(b, 'BT-120', r.text(cat, 'TaxExemptionReason'));
      r.touch(cat, 'TaxScheme', 'ID');
      breakdown.push(b);
    }
  }
  if (breakdown.length) o['BG-23'] = breakdown;
  const sum = r.one(root, 'LegalMonetaryTotal');
  put(o, 'BT-106', r.text(sum, 'LineExtensionAmount'));
  put(o, 'BT-109', r.text(sum, 'TaxExclusiveAmount'));
  put(o, 'BT-112', r.text(sum, 'TaxInclusiveAmount'));
  put(o, 'BT-107', r.text(sum, 'AllowanceTotalAmount'));
  put(o, 'BT-108', r.text(sum, 'ChargeTotalAmount'));
  put(o, 'BT-113', r.text(sum, 'PrepaidAmount'));
  put(o, 'BT-114', r.text(sum, 'PayableRoundingAmount'));
  put(o, 'BT-115', r.text(sum, 'PayableAmount'));

  const lines = r
    .all(root, credit ? 'CreditNoteLine' : 'InvoiceLine')
    .map((li) => line(r, li, credit));
  if (lines.length) o['BG-25'] = lines;
  return o;
}
