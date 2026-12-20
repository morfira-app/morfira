import type { EInvoiceInput } from '@morfira/zod-schemas';

/**
 * Invoices modeled on the roofer demo (fictitious companies) in the contract by BT numbers
 * (ADR 0315). Spike V1 ran the same cases through KoSIT, veraPDF and Mustang — here
 * they check invoice, pre-check and mapping without a validation service.
 */

const verkaeufer = {
  'BT-27': 'Dachdeckerei Ziegler & Söhne GmbH',
  'BT-30': 'HRB 999999',
  'BT-31': 'DE999999999',
  'BT-32': '25/200/99999',
  'BT-34': 'rechnung@ziegler-dach.example',
  'BT-35': 'Hüttenweg 7',
  'BT-37': 'Hannover',
  'BT-38': '30159',
  'BT-40': 'DE',
  'BT-41': 'Büro Frau Öztürk',
  'BT-42': '+49 511 000000',
  'BT-43': 'buero@ziegler-dach.example',
} as const;

const gewerbekunde = {
  'BT-44': 'Wohnbau Lindenallee GmbH',
  'BT-48': 'DE888888888',
  'BT-49': 'eingang@wohnbau-linden.example',
  'BT-50': 'Lindenallee 12',
  'BT-52': 'Hannover',
  'BT-53': '30161',
  'BT-55': 'DE',
} as const;

const zahlung = {
  'BT-81': '58',
  'BG-17': [{ 'BT-84': 'DE02120300000000202051', 'BT-85': 'Dachdeckerei Ziegler & Söhne GmbH' }],
};

/** 1 — Reparatur, 19 %, Gewerbekunde: 2.063,30 netto, 392,03 USt. */
export const normalfall: EInvoiceInput = {
  'BT-1': 'RE-2026-0101',
  'BT-2': '2026-10-20',
  'BT-3': '380',
  'BT-9': '2026-11-03',
  'BT-10': 'BV Lindenallee 12',
  'BT-20': 'Zahlbar innerhalb von 14 Tagen ohne Abzug.',
  ...verkaeufer,
  ...gewerbekunde,
  'BT-72': '2026-10-16',
  'BT-75': 'Lindenallee 12',
  'BT-77': 'Hannover',
  'BT-78': '30161',
  'BT-80': 'DE',
  ...zahlung,
  'BT-83': 'RE-2026-0101',
  'BG-25': [
    {
      'BT-126': '1',
      'BT-153': 'Sturmschaden: Dachziegel ersetzen',
      'BT-154': 'Biberschwanz, naturrot',
      'BT-129': 14.5,
      'BT-130': 'MTK',
      'BT-146': 68.4,
      'BT-151': 'S',
      'BT-152': 19,
    },
    {
      'BT-126': '2',
      'BT-153': 'Firstziegel neu verlegen',
      'BT-129': 6,
      'BT-130': 'MTR',
      'BT-146': 42.75,
      'BT-151': 'S',
      'BT-152': 19,
    },
    {
      'BT-126': '3',
      'BT-153': 'Gerüst Anfahrt und Stellung „pauschal“',
      'BT-129': 1,
      'BT-130': 'LS',
      'BT-146': 380,
      'BT-151': 'S',
      'BT-152': 19,
    },
    {
      'BT-126': '4',
      'BT-153': 'Arbeitszeit Geselle',
      'BT-129': 7.5,
      'BT-130': 'HUR',
      'BT-146': 58,
      'BT-151': 'S',
      'BT-152': 19,
    },
  ],
};

/** 2 — § 13b to a general contractor, tax liability transfers (AE). */
export const paragraph13b: EInvoiceInput = {
  'BT-1': 'RE-2026-0102',
  'BT-2': '2026-10-20',
  'BT-3': '380',
  'BT-9': '2026-11-19',
  'BT-10': 'NU-Auftrag 2026-117',
  'BG-1': [{ 'BT-22': 'Steuerschuldnerschaft des Leistungsempfängers (§ 13b Abs. 2 Nr. 4 UStG).' }],
  ...verkaeufer,
  'BT-44': 'Hochbau Nord GmbH & Co. KG',
  'BT-48': 'DE777777777',
  'BT-49': 'rechnungen@hochbau-nord.example',
  'BT-50': 'Am Kanal 3',
  'BT-52': 'Laatzen',
  'BT-53': '30880',
  'BT-55': 'DE',
  'BT-72': '2026-10-16',
  ...zahlung,
  'BG-25': [
    {
      'BT-126': '1',
      'BT-153': 'Dachabdichtung Flachdach als Nachunternehmer',
      'BT-129': 220,
      'BT-130': 'MTK',
      'BT-146': 31.9,
      'BT-151': 'AE',
    },
    {
      'BT-126': '2',
      'BT-153': 'Attikaabdeckung Zink',
      'BT-129': 48,
      'BT-130': 'MTR',
      'BT-146': 54.2,
      'BT-151': 'AE',
    },
  ],
};

/** 3 — Final invoice after two partial payments: 24,000 net, 19,040 prepaid, 9,520 open. */
export const schlussrechnung: EInvoiceInput = {
  'BT-1': 'RE-2026-0110',
  'BT-2': '2026-10-21',
  'BT-3': '877',
  'BT-9': '2026-11-04',
  'BT-10': 'BV Lindenallee 12',
  'BT-11': 'Neueindeckung Lindenallee 12',
  'BG-1': [{ 'BT-22': 'Schlussrechnung über die Neueindeckung.' }],
  'BG-3': [
    { 'BT-25': 'AR-2026-0031', 'BT-26': '2026-09-01' },
    { 'BT-25': 'AR-2026-0044', 'BT-26': '2026-10-01' },
  ],
  ...verkaeufer,
  ...gewerbekunde,
  'BT-72': '2026-10-16',
  'BT-73': '2026-08-18',
  'BT-74': '2026-10-16',
  ...zahlung,
  'BT-113': '19040.00',
  'BG-25': [
    {
      'BT-126': '01.01',
      'BT-153': 'Altdeckung abbrechen und entsorgen',
      'BT-129': 270,
      'BT-130': 'MTK',
      'BT-146': 18.5,
      'BT-151': 'S',
      'BT-152': 19,
    },
    {
      'BT-126': '01.02',
      'BT-153': 'Lattung und Konterlattung',
      'BT-129': 270,
      'BT-130': 'MTK',
      'BT-146': 21,
      'BT-151': 'S',
      'BT-152': 19,
    },
    {
      'BT-126': '01.03',
      'BT-153': 'Unterdeckbahn diffusionsoffen',
      'BT-129': 270,
      'BT-130': 'MTK',
      'BT-146': 9.8,
      'BT-151': 'S',
      'BT-152': 19,
    },
    {
      'BT-126': '01.04',
      'BT-153': 'Tondachziegel eindecken',
      'BT-129': 270,
      'BT-130': 'MTK',
      'BT-146': 26.4,
      'BT-151': 'S',
      'BT-152': 19,
    },
    {
      'BT-126': '02.01',
      'BT-153': 'Dachrinne Zink, Halbrund 333',
      'BT-129': 46,
      'BT-130': 'MTR',
      'BT-146': 39.55,
      'BT-151': 'S',
      'BT-152': 19,
    },
    {
      'BT-126': '02.02',
      'BT-153': 'Fallrohr Zink DN 100',
      'BT-129': 22,
      'BT-130': 'MTR',
      'BT-146': '36.70',
      'BT-151': 'S',
      'BT-152': 19,
    },
    {
      'BT-126': '03.01',
      'BT-153': 'Gerüst Vorhaltung 8 Wochen',
      'BT-129': 1,
      'BT-130': 'LS',
      'BT-146': 934.3,
      'BT-151': 'S',
      'BT-152': 19,
    },
  ],
};

/**
 * 4 — Mixed: standard rate and zero rate (photovoltaics, § 12 para. 3 UStG), discount on the standard rate
 * as a percentage, surcharge as an amount, gross price with discount on one line item.
 */
export const gemischt: EInvoiceInput = {
  'BT-1': 'RE-2026-0120',
  'BT-2': '2026-10-22',
  'BT-3': '380',
  'BT-9': '2026-11-05',
  'BT-10': 'Auftrag 4711',
  ...verkaeufer,
  ...gewerbekunde,
  'BT-72': '2026-10-20',
  ...zahlung,
  'BG-20': [{ 'BT-93': 1000, 'BT-94': 3, 'BT-95': 'S', 'BT-96': 19, 'BT-97': 'Treuenachlass' }],
  'BG-21': [{ 'BT-99': 45, 'BT-102': 'S', 'BT-103': 19, 'BT-104': 'Entsorgungspauschale' }],
  'BG-25': [
    {
      'BT-126': '1',
      'BT-153': 'Dachreparatur',
      'BT-129': 10,
      'BT-130': 'HUR',
      'BT-146': 60,
      'BT-148': 65,
      'BT-151': 'S',
      'BT-152': 19,
    },
    {
      'BT-126': '2',
      'BT-153': 'Unterkonstruktion Photovoltaik',
      'BT-129': 1,
      'BT-130': 'LS',
      'BT-146': 1450,
      'BT-151': 'Z',
      'BT-152': 0,
    },
  ],
};
