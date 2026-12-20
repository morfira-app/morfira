import { createElement } from 'react';
import { renderToBuffer } from '@react-pdf/renderer';
import { ReportDocument } from '@morfira/report-renderer';
import type { ContextTree } from '@morfira/types';
import type { ReportBlock, ReportConfig } from '@morfira/zod-schemas';

import { registerServerReportFonts } from '../../report-fonts.js';
import type { BtObject } from './bt.js';

/**
 * The readable view of an incoming e-invoice (ADR 0319) — a PDF, typeset with
 * the same report as everything else (embedded font, no scripts).
 *
 * **Why not the KoSIT visualization:** it needs XSLT 2.0 (Saxon, i.e. Java) and had a
 * JavaScript hole via BT-122/BT-125 until 2026-10-13. An incoming invoice is foreign input.
 *
 * **Foreign values only in table cells:** headings and texts of the report resolve `${…}`;
 * cells do not. That is why every value from the invoice sits in a table here, and the headings
 * are fixed — an invoice that carries `${vars.x}` as a company name is printed exactly that way.
 */

type Row = Record<string, string>;

const TYPE_NAMES: Record<string, string> = {
  '326': 'Teilrechnung',
  '380': 'Rechnung',
  '381': 'Gutschrift',
  '383': 'Belastungsanzeige',
  '384': 'Rechnungskorrektur',
  '386': 'Vorauszahlungsrechnung',
  '389': 'Selbst ausgestellte Rechnung',
  '751': 'Rechnungsinformation',
  '875': 'Teilrechnung (Bauleistung)',
  '876': 'Teilschlussrechnung',
  '877': 'Schlussrechnung',
};

const VAT_NAMES: Record<string, string> = {
  S: 'Normalsatz',
  Z: 'Nullsatz',
  E: 'steuerfrei',
  AE: 'Steuerschuldnerschaft des Leistungsempfängers',
  K: 'innergemeinschaftliche Lieferung',
  G: 'Ausfuhr',
  O: 'nicht steuerbar',
  L: 'IGIC (Kanaren)',
  M: 'IPSI (Ceuta/Melilla)',
};

const PAYMENT_NAMES: Record<string, string> = {
  '1': 'nicht festgelegt',
  '10': 'bar',
  '20': 'Scheck',
  '30': 'Überweisung',
  '31': 'Auslandsüberweisung',
  '42': 'Zahlung auf Bankkonto',
  '48': 'Karte',
  '49': 'Lastschrift',
  '54': 'Kreditkarte',
  '55': 'Debitkarte',
  '57': 'Dauerauftrag',
  '58': 'SEPA-Überweisung',
  '59': 'SEPA-Lastschrift',
  '97': 'Verrechnung',
};

const str = (v: unknown): string =>
  typeof v === 'string' || typeof v === 'number' ? String(v) : '';
const list = (v: unknown): BtObject[] => (Array.isArray(v) ? (v as BtObject[]) : []);

function money(v: unknown, currency: string, digits = 2): string {
  if (typeof v !== 'number') return str(v);
  return `${new Intl.NumberFormat('de-DE', { minimumFractionDigits: 2, maximumFractionDigits: digits }).format(v)} ${currency}`;
}

function percent(v: unknown): string {
  return typeof v === 'number' ? `${new Intl.NumberFormat('de-DE').format(v)} %` : str(v);
}

function date(v: unknown): string {
  const s = str(v);
  const m = /^(\d{4})-(\d{2})-(\d{2})$/.exec(s);
  return m ? `${m[3]}.${m[2]}.${m[1]}` : s;
}

const coded = (code: unknown, names: Record<string, string>) => {
  const c = str(code);
  return c ? (names[c] ? `${names[c]} (${c})` : c) : '';
};

/** Rows “Angabe | Wert” (detail | value) without empty values. */
function pairs(entries: Array<[string, string]>): Row[] {
  return entries.filter(([, v]) => v.trim() !== '').map(([angabe, wert]) => ({ angabe, wert }));
}

function joinAddress(inv: BtObject, keys: string[]): string {
  const [l1, l2, l3, city, zip, sub, country] = keys.map((k) => str(inv[k]));
  return [l1, l2, l3, [zip, city].filter(Boolean).join(' '), sub, country]
    .filter(Boolean)
    .join(', ');
}

function partyRows(inv: BtObject, side: 'seller' | 'buyer'): Row[] {
  const k =
    side === 'seller'
      ? ['BT-27', 'BT-28', 'BT-29', 'BT-30', 'BT-31', 'BT-32', 'BT-34', 'BT-41', 'BT-42', 'BT-43']
      : ['BT-44', 'BT-45', 'BT-46', 'BT-47', 'BT-48', '', 'BT-49', 'BT-56', 'BT-57', 'BT-58'];
  const addr =
    side === 'seller'
      ? ['BT-35', 'BT-36', 'BT-162', 'BT-37', 'BT-38', 'BT-39', 'BT-40']
      : ['BT-50', 'BT-51', 'BT-163', 'BT-52', 'BT-53', 'BT-54', 'BT-55'];
  const v = (key: string) => (key ? str(inv[key]) : '');
  return pairs([
    ['Name', v(k[0]!)],
    ['Handelsname', v(k[1]!)],
    ['Anschrift', joinAddress(inv, addr)],
    ['Kennung', v(k[2]!)],
    ['Registernummer', v(k[3]!)],
    ['USt-IdNr.', v(k[4]!)],
    ['Steuernummer', v(k[5]!)],
    ['Elektronische Adresse', v(k[6]!)],
    ['Kontakt', [v(k[7]!), v(k[8]!), v(k[9]!)].filter(Boolean).join(' · ')],
  ]);
}

export interface ViewInput {
  invoice: BtObject;
  syntax: 'cii' | 'ubl';
  standard: string;
  container: 'xml' | 'pdf';
  filename: string;
  sha256: string;
  status: string;
}

export function viewModel(input: ViewInput): { config: ReportConfig; data: Record<string, Row[]> } {
  const inv = input.invoice;
  const cur = str(inv['BT-5']) || 'EUR';
  const lines = list(inv['BG-25']);
  const data: Record<string, Row[]> = {};
  const blocks: ReportBlock[] = [];
  let n = 0;
  const heading = (content: string, level: 1 | 2 = 2) =>
    blocks.push({
      id: `h${n++}`,
      type: 'heading',
      content,
      level,
      align: 'left',
      color: '#111827',
    } as ReportBlock);
  /** Column: field, header, alignment, fixed width in pt (otherwise the rest shares the row). */
  type Col = [string, string, 'left' | 'right', number?];
  const table = (key: string, rows: Row[], columns: Col[], title?: string) => {
    if (!rows.length) return;
    if (title) heading(title);
    // The report finds a table's rows under its block ID.
    data[`t-${key}`] = rows;
    blocks.push({
      id: `t-${key}`,
      type: 'table',
      sourceKey: key,
      columns: columns.map(([field, header, align, width]) => ({
        field,
        header,
        align,
        format: 'text',
        summary: 'none',
        ...(width ? { width } : {}),
      })),
      fontSize: 9,
      striped: true,
      showSummary: false,
    } as ReportBlock);
  };
  const kv = (key: string, rows: Row[], title?: string) =>
    table(
      key,
      rows,
      [
        ['angabe', 'Angabe', 'left', 150],
        ['wert', 'Wert', 'left'],
      ],
      title
    );

  heading(TYPE_NAMES[str(inv['BT-3'])] ?? 'Rechnung', 1);
  kv(
    'kopf',
    pairs([
      ['Nummer', str(inv['BT-1'])],
      ['Art', coded(inv['BT-3'], TYPE_NAMES)],
      ['Datum', date(inv['BT-2'])],
      ['Fällig am', date(inv['BT-9'])],
      ['Leistungsdatum', date(inv['BT-72'])],
      ['Abrechnungszeitraum', [date(inv['BT-73']), date(inv['BT-74'])].filter(Boolean).join(' – ')],
      ['Käuferreferenz / Leitweg-ID', str(inv['BT-10'])],
      ['Bestellung', str(inv['BT-13'])],
      ['Auftrag', str(inv['BT-14'])],
      ['Vertrag', str(inv['BT-12'])],
      ['Projekt', str(inv['BT-11'])],
      [
        'Vorausgegangene Rechnungen',
        list(inv['BG-3'])
          .map((p) => [str(p['BT-25']), date(p['BT-26'])].filter(Boolean).join(' vom '))
          .join(', '),
      ],
      ['Währung', cur],
    ])
  );
  kv('verkaeufer', partyRows(inv, 'seller'), 'Verkäufer');
  kv('kaeufer', partyRows(inv, 'buyer'), 'Käufer');
  kv(
    'lieferung',
    pairs([
      ['Empfänger', str(inv['BT-70'])],
      [
        'Lieferanschrift',
        joinAddress(inv, ['BT-75', 'BT-76', 'BT-165', 'BT-77', 'BT-78', 'BT-79', 'BT-80']),
      ],
    ]),
    'Lieferung'
  );
  table(
    'positionen',
    lines.map((l) => ({
      pos: str(l['BT-126']),
      bezeichnung: [str(l['BT-153']), str(l['BT-154'])].filter(Boolean).join(' — '),
      menge:
        `${typeof l['BT-129'] === 'number' ? new Intl.NumberFormat('de-DE').format(l['BT-129']) : str(l['BT-129'])} ${str(l['BT-130'])}`.trim(),
      preis: money(l['BT-146'], cur, 4),
      ust: [str(l['BT-151']), percent(l['BT-152'])].filter(Boolean).join(' '),
      netto: money(l['BT-131'], cur),
    })),
    [
      ['pos', 'Pos.', 'left', 34],
      ['bezeichnung', 'Bezeichnung', 'left'],
      ['menge', 'Menge', 'right', 64],
      ['preis', 'Einzelpreis', 'right', 78],
      ['ust', 'USt', 'left', 50],
      ['netto', 'Netto', 'right', 78],
    ],
    'Positionen'
  );
  table(
    'zuabschlaege',
    [
      ...list(inv['BG-20']).map((a) => ({
        art: 'Nachlass',
        grund: str(a['BT-97']) || str(a['BT-98']),
        betrag: money(a['BT-92'], cur),
        ust: str(a['BT-95']),
      })),
      ...list(inv['BG-21']).map((c) => ({
        art: 'Zuschlag',
        grund: str(c['BT-104']) || str(c['BT-105']),
        betrag: money(c['BT-99'], cur),
        ust: str(c['BT-102']),
      })),
    ],
    [
      ['art', 'Art', 'left'],
      ['grund', 'Grund', 'left'],
      ['ust', 'USt', 'left'],
      ['betrag', 'Betrag', 'right'],
    ],
    'Nachlässe und Zuschläge'
  );
  table(
    'steuer',
    list(inv['BG-23']).map((b) => ({
      kategorie: coded(b['BT-118'], VAT_NAMES),
      satz: percent(b['BT-119']),
      basis: money(b['BT-116'], cur),
      steuer: money(b['BT-117'], cur),
      grund: [str(b['BT-120']), str(b['BT-121'])].filter(Boolean).join(' · '),
    })),
    [
      ['kategorie', 'Kategorie', 'left'],
      ['satz', 'Satz', 'right'],
      ['basis', 'Basis', 'right'],
      ['steuer', 'Steuer', 'right'],
      ['grund', 'Befreiungsgrund', 'left'],
    ],
    'Umsatzsteuer'
  );
  kv(
    'summen',
    pairs([
      ['Summe der Positionen', money(inv['BT-106'], cur)],
      ['Nachlässe', money(inv['BT-107'], cur)],
      ['Zuschläge', money(inv['BT-108'], cur)],
      ['Gesamt netto', money(inv['BT-109'], cur)],
      ['Umsatzsteuer', money(inv['BT-110'], cur)],
      ['Gesamt brutto', money(inv['BT-112'], cur)],
      ['Bereits gezahlt', money(inv['BT-113'], cur)],
      ['Rundung', money(inv['BT-114'], cur)],
      ['Zahlbetrag', money(inv['BT-115'], cur)],
    ]),
    'Summen'
  );
  kv(
    'zahlung',
    pairs([
      ['Zahlungsart', coded(inv['BT-81'], PAYMENT_NAMES)],
      ['Verwendungszweck', str(inv['BT-83'])],
      ...list(inv['BG-17']).map((a): [string, string] => [
        'Konto',
        [str(a['BT-84']), str(a['BT-86']), str(a['BT-85'])].filter(Boolean).join(' · '),
      ]),
      ['Zahlungsbedingungen', str(inv['BT-20'])],
      ['Gläubiger-ID / Mandat', [str(inv['BT-90']), str(inv['BT-89'])].filter(Boolean).join(' · ')],
      ['Belastetes Konto', str(inv['BT-91'])],
      ['Karte', [str(inv['BT-87']), str(inv['BT-88'])].filter(Boolean).join(' · ')],
    ]),
    'Zahlung'
  );
  table(
    'notizen',
    list(inv['BG-1']).map((x) => ({ betreff: str(x['BT-21']), text: str(x['BT-22']) })),
    [
      ['betreff', 'Betreff', 'left'],
      ['text', 'Bemerkung', 'left'],
    ],
    'Bemerkungen'
  );
  table(
    'anlagen',
    list(inv['BG-24']).map((d) => ({
      kennung: str(d['BT-122']),
      beschreibung: str(d['BT-123']),
      datei: str(d['BT-125-2']) || str(d['BT-124']),
    })),
    [
      ['kennung', 'Kennung', 'left'],
      ['beschreibung', 'Beschreibung', 'left'],
      ['datei', 'Datei / Adresse', 'left'],
    ],
    'Anlagen'
  );
  kv(
    'herkunft',
    pairs([
      ['Datei', input.filename],
      [
        'Format',
        `${input.standard} (${input.syntax.toUpperCase()}${input.container === 'pdf' ? ', in PDF eingebettet' : ''})`,
      ],
      ['Prüfung', input.status],
      ['SHA-256 der Datei', input.sha256],
    ]),
    'Herkunft'
  );

  const config: ReportConfig = {
    page: {
      size: 'A4',
      orientation: 'portrait',
      margin: { top: 36, right: 36, bottom: 42, left: 36 },
      footer: {
        left: 'Ansicht einer E-Rechnung — maßgeblich sind die Daten der Rechnung selbst',
        center: '',
        right: 'Seite {page}/{pages}',
      },
    },
    blocks,
  } as ReportConfig;
  return { config, data };
}

/** Renders the view to a PDF. */
export async function renderEInvoiceView(input: ViewInput): Promise<Buffer> {
  registerServerReportFonts();
  const { config, data } = viewModel(input);
  const context = {
    sys: { LOCALE: 'de' },
    user: {},
    app: {},
    page: { elements: {} },
    params: {},
    flow: {},
    vars: {},
  } as unknown as ContextTree;
  const element = createElement(ReportDocument, { template: config, data, context, locale: 'de' });
  return renderToBuffer(element as Parameters<typeof renderToBuffer>[0]);
}
