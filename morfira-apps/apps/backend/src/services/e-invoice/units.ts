import type { EInvoice } from '@morfira/zod-schemas';

import type { EInvoiceIssue } from './precheck.js';

/**
 * Units of quantity (BT-130, BT-150) — ADR 0324.
 *
 * The standard demands codes from UN/ECE Recommendation 20 (`HUR` hour, `MTR` meter …). In a
 * trades app, however, the unit column says "Std", "m", "m²", "pauschal". Until 2026-10 the
 * step passed the text unchanged to the library, and it rejected with "must be equal to one of the
 * allowed values" — reported as "internal mapping error (please report)". In test bench R1 (run
 * 396) the assistant needed its last steps for this; the template "Rechnungen (Handwerk)" (invoices, trades) had
 * brought along the same translation as a SQL `CASE`, every freely built app would have had to reinvent it.
 *
 * Therefore the step translates itself: common German spellings to their code (visible as a hint
 * `MORFIRA-UNIT`), and what is neither a code nor a known spelling it rejects with rule,
 * BT number and examples — before the library sees it.
 */

/**
 * German spelling → code. Keys lowercase, without a trailing period. Deliberately only unambiguous ones: "St" is
 * piece, not the Rec 20 code `STK` (stick); "t" is tonne.
 */
export const UNIT_ALIASES: Readonly<Record<string, string>> = {
  // Time
  std: 'HUR',
  stunde: 'HUR',
  stunden: 'HUR',
  stde: 'HUR',
  h: 'HUR',
  min: 'MIN',
  minute: 'MIN',
  minuten: 'MIN',
  tag: 'DAY',
  tage: 'DAY',
  tg: 'DAY',
  woche: 'WEE',
  wochen: 'WEE',
  monat: 'MON',
  monate: 'MON',
  // Piece
  stk: 'H87',
  stck: 'H87',
  st: 'H87',
  stück: 'H87',
  stueck: 'H87',
  // Length, area, space
  m: 'MTR',
  meter: 'MTR',
  lfm: 'MTR',
  lfdm: 'MTR',
  'lfd. m': 'MTR',
  km: 'KMT',
  cm: 'CMT',
  mm: 'MMT',
  'm²': 'MTK',
  m2: 'MTK',
  qm: 'MTK',
  'm³': 'MTQ',
  m3: 'MTQ',
  cbm: 'MTQ',
  // Weight, volume
  kg: 'KGM',
  g: 'GRM',
  t: 'TNE',
  tonne: 'TNE',
  tonnen: 'TNE',
  l: 'LTR',
  ltr: 'LTR',
  liter: 'LTR',
  // Lump sum, set, pair
  pauschal: 'LS',
  pausch: 'LS',
  psch: 'LS',
  pschl: 'LS',
  pauschale: 'LS',
  satz: 'SET',
  set: 'SET',
  paar: 'PR',
};

/** Examples for the error message — the units that a trades business writes most often. */
const EXAMPLES = 'HUR (Std), MTR (m), MTK (m²), MTQ (m³), H87 (Stk), KGM (kg), LS (pauschal)';

/** Looks like a code (`HUR`, `C62`, `STK`) — stays as it is; it is checked against the list. */
const CODE_LIKE = /^[A-Z0-9]{2,3}$/;

function aliasKey(value: string): string {
  return value.trim().replace(/\.$/, '').replace(/\s+/g, ' ').toLowerCase();
}

type Line = EInvoice['BG-25'][number];

/**
 * Translates known spellings in BT-130/BT-150 to their code — **in place** — and
 * reports each translation as a hint. Pure, without the library: runs before the pre-check.
 */
export function normalizeUnits(inv: EInvoice): EInvoiceIssue[] {
  const notes: EInvoiceIssue[] = [];
  const seen = new Set<string>();
  inv['BG-25'].forEach((line: Line) => {
    for (const bt of ['BT-130', 'BT-150'] as const) {
      const value = line[bt];
      if (value === undefined || CODE_LIKE.test(value)) continue;
      const code = UNIT_ALIASES[aliasKey(value)];
      if (!code || code === value) continue;
      line[bt] = code;
      const key = `${bt}:${value}`;
      if (seen.has(key)) continue;
      seen.add(key);
      notes.push({
        level: 'info',
        rule: 'MORFIRA-UNIT',
        bt: [bt],
        message: `unit "${value}" written as UN/ECE code ${code}`,
        source: 'precheck',
      });
    }
  });
  return notes;
}

/**
 * Checks BT-130/BT-150 against the library's code list (UN/ECE Rec 20) — the same list on which it
 * would otherwise fail itself. `codes === null` (library without a list) checks nothing: then it stays with
 * its own message.
 */
export function unknownUnits(inv: EInvoice, codes: ReadonlySet<string> | null): EInvoiceIssue[] {
  if (!codes) return [];
  const issues: EInvoiceIssue[] = [];
  inv['BG-25'].forEach((line: Line, i) => {
    for (const bt of ['BT-130', 'BT-150'] as const) {
      const value = line[bt];
      if (value === undefined || codes.has(value)) continue;
      issues.push({
        level: 'error',
        rule: 'MORFIRA-UNIT',
        bt: [bt],
        message: `BG-25.${i}.${bt}: "${value}" is not a UN/ECE Rec 20 unit code — use e.g. ${EXAMPLES}`,
        source: 'precheck',
      });
    }
  });
  return issues;
}

let rec20: ReadonlySet<string> | null | undefined;
/** The Rec 20 list from the library's JSON schema (`$defs.codeLists.UNECERec20.enum`). */
export function unitCodesOf(library: { invoiceSchema?: unknown }): ReadonlySet<string> | null {
  if (rec20 !== undefined) return rec20;
  const schema = library.invoiceSchema as
    | { $defs?: { codeLists?: { UNECERec20?: { enum?: unknown } } } }
    | undefined;
  const list = schema?.$defs?.codeLists?.UNECERec20?.enum;
  rec20 = Array.isArray(list)
    ? new Set(list.filter((c): c is string => typeof c === 'string'))
    : null;
  return rec20;
}
