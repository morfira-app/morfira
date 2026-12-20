import { readFileSync } from 'node:fs';
import type { PoolClient } from 'pg';
import { describe, it, expect, vi, beforeEach } from 'vitest';
import {
  eInvoiceSchema,
  eInvoiceStepSchema,
  workflowEInvoiceStepSchema,
  type EInvoiceInput,
} from '@morfira/zod-schemas';

import {
  gemischt,
  normalfall,
  paragraph13b,
  schlussrechnung,
} from './helpers/e-invoice-fixtures.js';

/**
 * ADR 0315/0316 — the `e_invoice` step: contract by BT numbers → XRechnung/CII, checked by the
 * KoSIT validator when one is available.
 *
 * Without a validator, what is checked is what the step is itself responsible for: that it
 * calculates correctly (the library would accept any wrong total), that the pre-check reports the
 * same rule numbers as KoSIT (collected against KoSIT 1.6.3, XRechnung 2026-08-31), that the two
 * transformations from spike V1 take effect, and that the verdict knows three values — never
 * "valid" without a validator. The path against a real validator is covered by
 * `e-rechnung-pruefdienst.test.ts`.
 */

const { validatorUrlMock, validateMock, loadResourceMock, storeMock } = vi.hoisted(() => ({
  validatorUrlMock: vi.fn<() => string | null>(),
  validateMock: vi.fn(),
  loadResourceMock: vi.fn(),
  storeMock: vi.fn(),
}));

vi.mock('../db/pool.js', () => ({
  pool: { query: vi.fn(), connect: vi.fn(), on: vi.fn() },
  queryReadOnly: vi.fn(),
  checkDbConnection: vi.fn().mockResolvedValue(true),
}));
vi.mock('../services/e-invoice/validator.js', async (importOriginal) => ({
  ...(await importOriginal<typeof import('../services/e-invoice/validator.js')>()),
  validatorUrl: validatorUrlMock,
  validateWithService: validateMock,
}));
vi.mock('../services/resource-storage.js', async (importOriginal) => ({
  ...(await importOriginal<typeof import('../services/resource-storage.js')>()),
  loadResourceBytes: loadResourceMock,
  storeGeneratedResource: storeMock,
}));

const { computeTotals, roundCents } = await import('../services/e-invoice/compute.js');
const { precheck } = await import('../services/e-invoice/precheck.js');
const { toLibraryInvoice } = await import('../services/e-invoice/to-library.js');
const { createEInvoice, EInvoiceError, parseValidatorReport } =
  await import('../services/e-invoice/index.js');
const { normalizeUnits, unknownUnits, unitCodesOf, UNIT_ALIASES } =
  await import('../services/e-invoice/units.js');
const { hasValidLeitwegCheckDigits, leitwegRegion, looksLikeLeitwegId } =
  await import('../services/e-invoice/leitweg-id.js');
await import('../services/actions/steps-e-invoice.js');
await import('../services/actions/steps-files.js');
await import('../services/workflows/engine.js');
const { runStep } = await import('./helpers/run-step.js');
const { saveResourceStepSchema } = await import('@morfira/zod-schemas');
const { getWorkflowStepHandler } = await import('../services/workflows/registry.js');
const { buildSystemContextTree } = await import('../services/context.js');
type StepContext = import('../services/actions/types.js').StepContext;
type WorkflowStepContext = import('../services/workflows/types.js').WorkflowStepContext;

const bericht = (name: string) =>
  readFileSync(new URL(`./helpers/kosit/${name}`, import.meta.url), 'utf8');
const parse = (input: EInvoiceInput) => eInvoiceSchema.parse(input);
const without = (input: EInvoiceInput, ...keys: string[]): EInvoiceInput => {
  const copy = { ...input } as Record<string, unknown>;
  for (const k of keys) delete copy[k];
  return copy as EInvoiceInput;
};
const xmlOf = (base64: string) => Buffer.from(base64, 'base64').toString('utf8');
const rules = (issues: Array<{ rule: string }>) => issues.map((i) => i.rule);

beforeEach(() => {
  validatorUrlMock.mockReset();
  validatorUrlMock.mockReturnValue(null);
  validateMock.mockReset();
  loadResourceMock.mockReset();
  storeMock.mockReset();
  storeMock.mockResolvedValue({ id: 9, url: '/api/resources/4/by-name/x', filename: 'x' });
});

describe('Vertrag nach BT-Nummern', () => {
  it('weist einen unbekannten Schlüssel ab, statt ihn fallen zu lassen', () => {
    const r = eInvoiceSchema.safeParse({ ...normalfall, 'BT-480': 'DE1' });
    expect(r.success).toBe(false);
  });

  it('nimmt Beträge als Zahl und als Zahl-Text (pg liefert numeric als Text)', () => {
    const inv = parse(schlussrechnung);
    expect(inv['BT-113']).toBe(19040);
    expect(inv['BG-25'][5]!['BT-146']).toBe(36.7);
  });

  it('setzt EUR, wenn keine Währung angegeben ist', () => {
    expect(parse(normalfall)['BT-5']).toBe('EUR');
  });

  it('verlangt mindestens eine Position', () => {
    expect(eInvoiceSchema.safeParse({ ...normalfall, 'BG-25': [] }).success).toBe(false);
  });
});

describe('Rechnen (Auflage A3)', () => {
  it('rundet kaufmännisch, auch bei Binärresten und negativ', () => {
    expect(roundCents(1.005)).toBe(1.01);
    expect(roundCents(-1.005)).toBe(-1.01);
    expect(roundCents(0.1 + 0.2)).toBe(0.3);
  });

  it('rechnet die Reparatur auf den Cent wie im Spike', () => {
    const t = computeTotals(parse(normalfall));
    expect(t.lines.map((l) => l.net)).toEqual([991.8, 256.5, 380, 435]);
    expect([t.lineTotal, t.tax, t.taxInclusive, t.payable]).toEqual([
      2063.3, 392.03, 2455.33, 2455.33,
    ]);
  });

  it('zieht bei der Schlussrechnung die Abschläge vom Zahlbetrag ab', () => {
    const t = computeTotals(parse(schlussrechnung));
    expect([t.taxExclusive, t.tax, t.taxInclusive, t.prepaid, t.payable]).toEqual([
      24000, 4560, 28560, 19040, 9520,
    ]);
  });

  it('verteilt Nachlass und Zuschlag auf die Kategorie und rechnet den Prozentsatz aus', () => {
    const t = computeTotals(parse(gemischt));
    expect(t.allowanceCharges.map((a) => a.amount)).toEqual([30, 45]);
    expect(t.breakdown).toEqual([
      { category: 'S', rate: 19, taxable: 615, tax: 116.85 },
      { category: 'Z', rate: 0, taxable: 1450, tax: 0 },
    ]);
    expect([t.allowanceTotal, t.chargeTotal, t.taxExclusive, t.taxInclusive]).toEqual([
      30, 45, 2065, 2181.85,
    ]);
  });

  it('setzt für § 13b Grund und Code ein, ohne dass die App sie kennen muss', () => {
    const [ae] = computeTotals(parse(paragraph13b)).breakdown;
    expect(ae).toMatchObject({ category: 'AE', rate: 0, tax: 0, reasonCode: 'VATEX-EU-AE' });
  });
});

describe('Vorprüfung (Auflage A2) — dieselben Regelnummern wie KoSIT', () => {
  const check = (
    input: EInvoiceInput,
    format: 'xrechnung-cii' | 'xrechnung-ubl' | 'cii' = 'xrechnung-cii'
  ) => {
    const inv = parse(input);
    return precheck(inv, computeTotals(inv), format);
  };

  it('lässt die vier Rechnungen der Demo ohne Meldung durch', () => {
    for (const f of [normalfall, paragraph13b, schlussrechnung, gemischt])
      expect(check(f)).toEqual([]);
  });

  it('§ 13b ohne Kennung des Kunden: BR-AE-02 mit BT-48 und BT-47', () => {
    const issues = check(without(paragraph13b, 'BT-48'));
    expect(issues).toHaveLength(1);
    expect(issues[0]).toMatchObject({ rule: 'BR-AE-02', bt: ['BT-48', 'BT-47'], level: 'error' });
    expect(check({ ...without(paragraph13b, 'BT-48'), 'BT-47': 'HRA 200001' })).toEqual([]);
  });

  it('Satz passend zur Kategorie: S über 0 (BR-S-05), Z/E/AE genau 0', () => {
    const line = normalfall['BG-25'][0]!;
    expect(rules(check({ ...normalfall, 'BG-25': [{ ...line, 'BT-152': 0 }] }))).toEqual([
      'BR-S-05',
    ]);
    expect(rules(check({ ...normalfall, 'BG-25': [{ ...line, 'BT-152': undefined }] }))).toEqual([
      'BR-S-05',
    ]);
    expect(rules(check({ ...normalfall, 'BG-25': [{ ...line, 'BT-151': 'Z' }] }))).toEqual([
      'BR-Z-05',
    ]);
    expect(rules(check({ ...normalfall, 'BG-25': [{ ...line, 'BT-151': 'AE' }] }))).toEqual([
      'BR-AE-05',
    ]);
  });

  it('steuerfrei ohne Grund: BR-E-10; mit Grund in BG-23 nicht', () => {
    const line = { ...normalfall['BG-25'][0]!, 'BT-151': 'E' as const, 'BT-152': 0 };
    expect(rules(check({ ...normalfall, 'BG-25': [line] }))).toEqual(['BR-E-10']);
    expect(
      check({
        ...normalfall,
        'BG-25': [line],
        'BG-23': [{ 'BT-118': 'E', 'BT-120': 'Steuerfrei nach § 4 Nr. 12 UStG' }],
      })
    ).toEqual([]);
  });

  it('Verkäufer ohne USt-IdNr. und Steuernummer: die Regel der Kategorie', () => {
    expect(rules(check(without(normalfall, 'BT-31', 'BT-32')))).toEqual(['BR-S-02']);
  });

  it('XRechnung-Pflichtangaben mit den Nummern, die KoSIT meldet', () => {
    const cases: Array<[string[], string[]]> = [
      [['BT-10'], ['BR-DE-15']],
      [['BT-34'], ['PEPPOL-EN16931-R020']],
      [['BT-49'], ['PEPPOL-EN16931-R010']],
      [['BT-37'], ['BR-DE-3']],
      [['BT-38'], ['BR-DE-4']],
      [['BT-52'], ['BR-DE-8']],
      [['BT-53'], ['BR-DE-9']],
      [['BT-42'], ['BR-DE-6']],
      [['BT-41', 'BT-42', 'BT-43'], ['BR-DE-2']],
      [['BT-81', 'BG-17'], ['BR-DE-1']],
    ];
    for (const [keys, expected] of cases) {
      expect(rules(check(without(normalfall, ...keys))), keys.join('+')).toEqual(expected);
    }
  });

  it('dieselben Lücken sind in CII EN 16931 keine Fehler', () => {
    expect(check(without(normalfall, 'BT-10', 'BT-34', 'BT-41', 'BT-42', 'BT-43'), 'cii')).toEqual(
      []
    );
  });

  it('Überweisung ohne Konto: BR-DE-23-a in XRechnung, CII-SR-470 in CII', () => {
    const ohneKonto = without(normalfall, 'BG-17');
    expect(rules(check(ohneKonto))).toEqual(['BR-DE-23-a']);
    expect(rules(check(ohneKonto, 'cii'))).toEqual(['CII-SR-470']);
  });

  it('Nachlass ohne Betrag und ohne Grund: BR-31 und BR-33', () => {
    const issues = check({ ...normalfall, 'BG-20': [{ 'BT-95': 'S', 'BT-96': 19 }] });
    expect(rules(issues)).toEqual(['BR-31', 'BR-33']);
  });

  it('Abrechnungszeitraum rückwärts: BR-29', () => {
    expect(rules(check({ ...normalfall, 'BT-73': '2026-10-10', 'BT-74': '2026-10-01' }))).toEqual([
      'BR-29',
    ]);
  });

  it('eine Anlage als Word-Datei: BR-CL-24', () => {
    const inv = parse(normalfall);
    const issues = precheck(inv, computeTotals(inv), 'xrechnung-cii', [
      {
        filename: 'lv.docx',
        contentType: 'application/vnd.openxmlformats-officedocument.wordprocessingml.document',
      },
      { filename: 'lv.pdf', contentType: 'application/pdf' },
    ]);
    expect(rules(issues)).toEqual(['BR-CL-24']);
  });
});

describe('Abbildung auf die Bibliothek', () => {
  const map = (input: EInvoiceInput, format: 'xrechnung-cii' | 'xrechnung-ubl' | 'cii') => {
    const inv = parse(input);
    return toLibraryInvoice(inv, computeTotals(inv), format);
  };
  const body = (m: ReturnType<typeof map>) =>
    (m.invoice as unknown as { 'ubl:Invoice': Record<string, unknown> })['ubl:Invoice'];

  it('A1: CII trägt nur den letzten Abschlag als Verweis, alle stehen im Text', () => {
    const m = map(schlussrechnung, 'xrechnung-cii');
    expect(body(m)['cac:BillingReference']).toEqual([
      {
        'cac:InvoiceDocumentReference': { 'cbc:ID': 'AR-2026-0044', 'cbc:IssueDate': '2026-10-01' },
      },
    ]);
    expect(body(m)['cbc:Note']).toEqual([
      'Schlussrechnung über die Neueindeckung.\n\nVorausgegangene Rechnungen: AR-2026-0031 vom 01.09.2026, AR-2026-0044 vom 01.10.2026.',
    ]);
    expect(rules(m.issues)).toEqual(['MORFIRA-CII-BG3']);
  });

  it('UBL behält beide Verweise und die Notiz unverändert', () => {
    const m = map(schlussrechnung, 'xrechnung-ubl');
    expect(body(m)['cac:BillingReference']).toHaveLength(2);
    expect(body(m)['cbc:Note']).toEqual(['Schlussrechnung über die Neueindeckung.']);
    expect(m.issues).toEqual([]);
  });

  it('der Bruttopreis entfällt in CII mit Hinweis, in UBL bleibt er', () => {
    const preis = (m: ReturnType<typeof map>) =>
      (body(m)['cac:InvoiceLine'] as Array<Record<string, Record<string, unknown>>>)[0]![
        'cac:Price'
      ]!;
    expect(preis(map(gemischt, 'cii'))['cac:AllowanceCharge']).toBeUndefined();
    expect(rules(map(gemischt, 'cii').issues)).toEqual(['MORFIRA-CII-BT148']);
    expect(preis(map(gemischt, 'xrechnung-ubl'))['cac:AllowanceCharge']).toMatchObject({
      'cbc:Amount': '5',
      'cbc:BaseAmount': '65',
    });
  });

  it('schreibt die E-Mail-Adresse mit Schema EM und lässt leere Felder weg', () => {
    const party = (
      body(map(normalfall, 'cii'))['cac:AccountingSupplierParty'] as Record<
        string,
        Record<string, unknown>
      >
    )['cac:Party']!;
    expect(party['cbc:EndpointID@schemeID']).toBe('EM');
    expect(party).not.toHaveProperty('cac:PartyName');
  });
});

describe('KoSIT-Bericht lesen', () => {
  it('abgelehnt: Szenario, Prüfer und BR-AE-02 mit BT-Nummern, ohne Präfix im Text', () => {
    const r = parseValidatorReport(bericht('bericht-abgelehnt.xml'));
    expect(r.accepted).toBe(false);
    expect(r.scenario).toBe('EN16931 XRechnung (CII)');
    expect(r.engine).toBe('KoSIT Validator 1.6.3');
    expect(r.issues.map((i) => i.rule)).toEqual(['BR-AE-02', 'BR-AE-02']);
    expect(r.issues[0]!.bt).toEqual([
      'BG-25',
      'BT-151',
      'BT-31',
      'BT-32',
      'BT-63',
      'BT-48',
      'BT-47',
    ]);
    expect(r.issues[0]!.message).toMatch(/^An Invoice that contains/);
  });

  it('Schemafehler heißen XSD — keine Freigabe je Regel trifft sie', () => {
    const r = parseValidatorReport(bericht('bericht-xsd.xml'));
    expect(r.accepted).toBe(false);
    expect(r.issues[0]).toMatchObject({ rule: 'XSD', level: 'error' });
  });

  it('angenommen: kein Fehler', () => {
    const r = parseValidatorReport(bericht('bericht-angenommen.xml'));
    expect(r.accepted).toBe(true);
    expect(r.issues.filter((i) => i.level === 'error')).toEqual([]);
  });
});

// ADR 0324 — test bench R1, run 396: the assistant wrote “m” and “Std” raw into BT-130; the library
// rejected it, and the step reported that as “internal mapping error (please report)”.
describe('Einheiten (ADR 0324)', () => {
  const mitEinheiten = (...einheiten: string[]): EInvoiceInput => ({
    ...normalfall,
    'BG-25': normalfall['BG-25'].slice(0, einheiten.length).map((l, i) => ({
      ...l,
      'BT-130': einheiten[i]!,
    })),
  });

  it('übersetzt gängige deutsche Schreibweisen auf den Code und sagt es als Hinweis', () => {
    const inv = parse(mitEinheiten('Std.', 'm', 'm²', 'pauschal'));
    const notes = normalizeUnits(inv);
    expect(inv['BG-25'].map((l) => l['BT-130'])).toEqual(['HUR', 'MTR', 'MTK', 'LS']);
    expect(notes.map((n) => [n.level, n.rule, n.bt[0]])).toEqual([
      ['info', 'MORFIRA-UNIT', 'BT-130'],
      ['info', 'MORFIRA-UNIT', 'BT-130'],
      ['info', 'MORFIRA-UNIT', 'BT-130'],
      ['info', 'MORFIRA-UNIT', 'BT-130'],
    ]);
  });

  it('lässt Codes stehen — auch STK, das nach „Stk“ aussieht, aber Stick heißt', () => {
    const inv = parse(mitEinheiten('C62', 'STK', 'Stk'));
    expect(normalizeUnits(inv)).toHaveLength(1);
    expect(inv['BG-25'].map((l) => l['BT-130'])).toEqual(['C62', 'STK', 'H87']);
  });

  it('jede Übersetzung zielt auf einen Code der Bibliothek', async () => {
    const codes = unitCodesOf(await import('@e-invoice-eu/core'));
    expect(codes?.size).toBeGreaterThan(1000);
    const fremd = Object.entries(UNIT_ALIASES).filter(([, code]) => !codes!.has(code));
    expect(fremd).toEqual([]);
  });

  it('eine unbekannte Einheit nennt BT, Position und Beispiele', () => {
    const inv = parse(mitEinheiten('HUR', 'Eimer'));
    const issues = unknownUnits(inv, new Set(['HUR']));
    expect(issues).toEqual([
      expect.objectContaining({ level: 'error', rule: 'MORFIRA-UNIT', bt: ['BT-130'] }),
    ]);
    expect(issues[0]!.message).toMatch(
      /^BG-25\.1\.BT-130: "Eimer" is not a UN\/ECE Rec 20 unit code — use e\.g\. HUR \(Std\)/
    );
  });

  it('der Fall aus R1: „m“ und „Std“ ergeben eine Rechnung mit MTR und HUR', async () => {
    const r = await createEInvoice({
      data: mitEinheiten('m', 'Std'),
      format: 'xrechnung-cii',
      validation: 'auto',
    });
    const xml = xmlOf(r.file.base64);
    expect(xml).toContain('unitCode="MTR"');
    expect(xml).toContain('unitCode="HUR"');
    expect(rules(r.issues)).toContain('MORFIRA-UNIT');
  }, 30_000);

  it('eine unbekannte Einheit bricht mit MORFIRA-UNIT ab, nicht als Fehler der Plattform', async () => {
    const err = await createEInvoice({
      data: mitEinheiten('Eimer'),
      format: 'cii',
      validation: 'auto',
    }).catch((e: unknown) => e);
    expect(err).toBeInstanceOf(EInvoiceError);
    expect((err as Error).message).toMatch(
      /^e_invoice: unknown unit of measure — MORFIRA-UNIT \(BT-130\)/
    );
    expect((err as Error).message).not.toContain('please report');
  }, 30_000);
});

// ADR 0326 — test bench R1, run 399: `'BT-126', p.pos` from an integer column arrived as a JSON number,
// and the contract stopped the correctly built invoice with “Expected string, received number”.
describe('Zahlen, wo Text verlangt ist (ADR 0326)', () => {
  const mitZahlen = (): EInvoiceInput => ({
    ...normalfall,
    'BT-1': 1042,
    'BT-3': 380,
    'BT-53': 30161,
    'BG-25': normalfall['BG-25'].map((l, i) => ({ ...l, 'BT-126': i + 1 })),
  });

  it('macht aus Positionsnummer, Rechnungsnummer, Art und PLZ als Zahl Text', () => {
    const inv = parse(mitZahlen());
    expect(inv['BG-25'].map((l) => l['BT-126'])).toEqual(['1', '2', '3', '4']);
    expect([inv['BT-1'], inv['BT-3'], inv['BT-53']]).toEqual(['1042', '380', '30161']);
  });

  it('meldet alles andere wie bisher — mit dem Typ, nicht als „Invalid input“', () => {
    const r = eInvoiceSchema.safeParse({ ...normalfall, 'BT-1': { nr: 1 }, 'BT-44': Number.NaN });
    expect(r.success).toBe(false);
    expect(r.error!.issues.map((i) => [i.path.join('.'), i.message])).toEqual([
      ['BT-1', 'Expected string, received object'],
      ['BT-44', 'Expected string, received nan'],
    ]);
  });

  it('eine unbekannte Rechnungsart bleibt abgelehnt, auch als Zahl', () => {
    expect(eInvoiceSchema.safeParse({ ...normalfall, 'BT-3': 381 }).success).toBe(false);
  });

  it('der Fall aus R1: Positionsnummern als Zahl ergeben eine Rechnung', async () => {
    const r = await createEInvoice({ data: mitZahlen(), format: 'cii', validation: 'auto' });
    const xml = xmlOf(r.file.base64);
    expect(r.invoiceNumber).toBe('1042');
    expect(xml).toMatch(/<ram:LineID>2<\/ram:LineID>/);
  }, 30_000);
});

// ADR 0327 — phase 6: KoSIT only checks that BT-10 is set. A mistyped Leitweg-ID is a valid
// XRechnung and is only noticed at the authority's portal — after the lock (“Festschreiben”).
describe('Leitweg-ID (ADR 0327)', () => {
  it('rechnet die Prüfziffer wie die KoSIT-Spezifikation 2.0.2 (Beispiel aus Kap. 2.4)', () => {
    expect(hasValidLeitwegCheckDigits('04011000-1234512345-06')).toBe(true);
    expect(hasValidLeitwegCheckDigits('04011000-1234512345-07')).toBe(false);
    // Letters count A = 10 … Z = 35, upper and lower case alike; the fine addressing is optional.
    expect(hasValidLeitwegCheckDigits('991-33333TEST-33')).toBe(true);
    expect(hasValidLeitwegCheckDigits('991-33333test-33')).toBe(true);
    expect(hasValidLeitwegCheckDigits('05315000-Bau7-90')).toBe(true);
  });

  it('erkennt nur, was wie eine Leitweg-ID gebaut ist — kein Bestellzeichen, kein Datum', () => {
    expect(leitwegRegion('991-33333TEST-33')).toBe('bund');
    expect(leitwegRegion('04011000-1234512345-06')).toBe('land');
    for (const v of [
      'BV Lindenallee 12',
      'Auftrag 4711',
      '2026-04-17',
      '17-0815-99',
      '04011000-06x',
    ])
      expect(looksLikeLeitwegId(v), v).toBe(false);
  });

  const mit = (bt10: string): EInvoiceInput => ({ ...normalfall, 'BT-10': bt10 });
  const leitweg = (input: EInvoiceInput, format: Parameters<typeof precheck>[2]) => {
    const inv = parse(input);
    return precheck(inv, computeTotals(inv), format)
      .filter((i) => i.rule.startsWith('MORFIRA-LEITWEG'))
      .map((i) => [i.level, i.rule, i.bt[0]]);
  };

  it('eine gültige Leitweg-ID in einer XRechnung: keine Meldung', () => {
    expect(leitweg(mit('991-33333TEST-33'), 'xrechnung-cii')).toEqual([]);
    expect(leitweg(mit('991-33333TEST-33'), 'xrechnung-ubl')).toEqual([]);
  });

  it('eine vertippte Leitweg-ID warnt — blockiert aber nicht, BT-10 kann auch ein Zeichen sein', () => {
    expect(leitweg(mit('991-33333TEST-34'), 'xrechnung-cii')).toEqual([
      ['warning', 'MORFIRA-LEITWEG-ID', 'BT-10'],
    ]);
  });

  it('eine Leitweg-ID in einem PDF-Format oder ohne XRechnung-Regeln: Hinweis auf xrechnung-cii', () => {
    for (const format of ['zugferd', 'zugferd-xrechnung', 'cii'] as const)
      expect(leitweg(mit('991-33333TEST-33'), format), format).toEqual([
        ['info', 'MORFIRA-LEITWEG-FORMAT', 'BT-10'],
      ]);
  });

  it('ein gewöhnliches Zeichen des Käufers bleibt still', () => {
    expect(leitweg(normalfall, 'zugferd')).toEqual([]);
  });
});

describe('createEInvoice — das Urteil kennt drei Werte', () => {
  const report = (name: string, accepted: boolean) => ({
    ...parseValidatorReport(bericht(name)),
    accepted,
    reportXml: bericht(name),
  });

  it('ohne Prüfdienst: XML entsteht, Urteil „nicht geprüft“, nie „gültig“', async () => {
    const r = await createEInvoice({
      data: normalfall,
      format: 'xrechnung-cii',
      validation: 'auto',
    });
    expect(r.status).toBe('not_checked');
    expect(r.checkedBy).toBeNull();
    expect(r.reportFile).toBeUndefined();
    expect(rules(r.issues)).toEqual(['MORFIRA-NOT-CHECKED']);
    expect(r.file).toMatchObject({ filename: 'RE-2026-0101.xml', mimeType: 'application/xml' });
    const xml = xmlOf(r.file.base64);
    expect(xml).toContain('<ram:ID>RE-2026-0101</ram:ID>');
    expect(xml).toContain('urn:xeinkauf.de:kosit:xrechnung_3.0');
    expect(xml).toContain('Gerüst Anfahrt und Stellung „pauschal“');
    expect(xml).toContain('<ram:DuePayableAmount>2455.33</ram:DuePayableAmount>');
  }, 30_000);

  it('ohne Prüfdienst und `required`: Abbruch', async () => {
    await expect(
      createEInvoice({ data: normalfall, format: 'cii', validation: 'required' })
    ).rejects.toThrow(/no validator is set up/);
  });

  it('eine unvollständige Rechnung bricht vor der Bibliothek ab — mit Regel und BT', async () => {
    const err = await createEInvoice({
      data: without(normalfall, 'BT-10'),
      format: 'xrechnung-cii',
      validation: 'auto',
    }).catch((e: unknown) => e);
    expect(err).toBeInstanceOf(EInvoiceError);
    expect((err as Error).message).toBe(
      'e_invoice: the invoice is incomplete — BR-DE-15 (BT-10): XRechnung needs the buyer reference — a Leitweg-ID or any reference the buyer gave (BT-10)'
    );
  });

  it('ein Tippfehler im Vertrag nennt den Schlüssel', async () => {
    await expect(
      createEInvoice({ data: { ...normalfall, 'BT-480': 'x' }, format: 'cii', validation: 'auto' })
    ).rejects.toThrow('CONTRACT (BT-480): invoice: unknown key BT-480');
  });

  it('angenommen ⇒ „gültig“ samt Prüfbericht zum Aufbewahren', async () => {
    validatorUrlMock.mockReturnValue('http://einvoice-validator:8080');
    validateMock.mockResolvedValue(report('bericht-angenommen.xml', true));
    const r = await createEInvoice({
      data: normalfall,
      format: 'xrechnung-cii',
      validation: 'required',
    });
    expect(r.status).toBe('valid');
    expect(r.checkedBy).toBe('KoSIT Validator 1.6.3');
    expect(r.scenario).toBe('EN16931 XRechnung (CII)');
    expect(r.reportFile).toMatchObject({
      filename: 'RE-2026-0101.pruefbericht.xml',
      mimeType: 'application/xml',
    });
    expect(xmlOf(r.reportFile!.base64)).toContain('<rep:accept');
    expect(validateMock).toHaveBeenCalledWith(
      'http://einvoice-validator:8080',
      expect.stringContaining('RE-2026-0101')
    );
  }, 30_000);

  it('abgelehnt wegen einer freigegebenen Regel ⇒ „freigegeben“, nicht „gültig“', async () => {
    validatorUrlMock.mockReturnValue('http://einvoice-validator:8080');
    validateMock.mockResolvedValue(report('bericht-abgelehnt.xml', false));
    const data = without(paragraph13b, 'BT-48');
    await expect(
      createEInvoice({ data, format: 'xrechnung-cii', validation: 'auto' })
    ).rejects.toThrow(/BR-AE-02/);
    const r = await createEInvoice({
      data,
      format: 'xrechnung-cii',
      validation: 'auto',
      allowRules: ['BR-AE-02'],
    });
    expect(r.status).toBe('released');
    expect(r.issues.filter((i) => i.source === 'validator').map((i) => i.rule)).toEqual([
      'BR-AE-02',
      'BR-AE-02',
    ]);
  }, 30_000);

  it('ein Schemafehler bleibt blockierend, auch wenn „XSD“ freigegeben würde', async () => {
    validatorUrlMock.mockReturnValue('http://einvoice-validator:8080');
    validateMock.mockResolvedValue(report('bericht-xsd.xml', false));
    await expect(
      createEInvoice({
        data: normalfall,
        format: 'xrechnung-cii',
        validation: 'auto',
        allowRules: ['XSD'],
      })
    ).rejects.toThrow(/rejected the invoice — XSD/);
  }, 30_000);

  it('Prüfdienst eingerichtet, aber weg: `auto` meldet „nicht geprüft“ mit Grund, `required` bricht ab', async () => {
    validatorUrlMock.mockReturnValue('http://einvoice-validator:8080');
    validateMock.mockRejectedValue(new Error('fetch failed'));
    const r = await createEInvoice({ data: normalfall, format: 'cii', validation: 'auto' });
    expect(r.status).toBe('not_checked');
    expect(r.issues.at(-1)).toMatchObject({
      rule: 'MORFIRA-VALIDATOR-UNAVAILABLE',
      level: 'warning',
    });
    await expect(
      createEInvoice({ data: normalfall, format: 'cii', validation: 'required' })
    ).rejects.toThrow('e_invoice: validator unavailable: fetch failed');
  }, 30_000);
});

describe('Schritt e_invoice in Aktion und Workflow', () => {
  function actionCtx(vars: Record<string, unknown>): StepContext {
    const context = buildSystemContextTree({ appId: 4, username: 'buero' });
    context.vars = vars;
    return {
      context,
      vars,
      isAdmin: false,
      dryRun: false,
      signal: new AbortController().signal,
      client: { query: vi.fn() } as unknown as PoolClient,
      events: [],
      notifications: [],
      artifacts: [],
      invokeStack: [1],
    };
  }
  function workflowCtx(vars: Record<string, unknown>): WorkflowStepContext {
    const context = buildSystemContextTree({
      appId: 0,
      username: 'system:workflow',
      isAdmin: true,
    });
    context.vars = vars;
    return {
      context,
      vars,
      username: 'system:workflow',
      workflowId: 1,
      runId: 1,
      callStack: [1],
      signal: new AbortController().signal,
      events: [],
    };
  }

  it('Aktion: liest den Vertrag aus der ersten Zeile einer Abfrage und legt die XML als Download ab', async () => {
    const ctx = actionCtx({ rechnung: [{ bt: normalfall }] });
    const step = eInvoiceStepSchema.parse({
      type: 'e_invoice',
      sourceKey: 'rechnung.0.bt',
      resultKey: 'erechnung',
    });
    const out = await runStep(step, ctx);
    // `resultKey` gets the whole result, the run log the short version (without file and report).
    expect(out.value).toBe(ctx.vars['erechnung']);
    expect(out.output).toEqual({
      status: 'not_checked',
      invoiceNumber: 'RE-2026-0101',
      filename: 'RE-2026-0101.xml',
      issues: expect.any(Number),
    });
    expect(ctx.artifacts).toHaveLength(1);
    expect(ctx.artifacts[0]!.mimeType).toBe('application/xml');
    expect(ctx.vars['erechnung']).toMatchObject({ status: 'not_checked', format: 'xrechnung-cii' });
  }, 30_000);

  it('Aktion: das Leistungsverzeichnis aus einer gespeicherten Datei wird eingebettet', async () => {
    loadResourceMock.mockResolvedValue({
      bytes: Buffer.from('%PDF-1.7 LV'),
      mimeType: 'application/pdf',
      filename: 'lv.pdf',
    });
    const ctx = actionCtx({ bt: schlussrechnung });
    const step = eInvoiceStepSchema.parse({
      type: 'e_invoice',
      sourceKey: 'bt',
      format: 'xrechnung-ubl',
      attachments: [{ source: 'resource', resourceId: '17', filename: 'Leistungsverzeichnis.pdf' }],
    });
    await runStep(step, ctx);
    const xml = xmlOf(ctx.artifacts[0]!.base64);
    expect(xml).toContain('filename="Leistungsverzeichnis.pdf"');
    expect(xml).toContain(Buffer.from('%PDF-1.7 LV').toString('base64'));
    expect(loadResourceMock).toHaveBeenCalledWith(ctx.client, 4, 17);
  }, 30_000);

  // Found 2026-10-24 while building ZUGFeRD (ADR 0318): the library silently dropped BG-24 in every CII format
  // — the test above only checked UBL. Now attachment and reference are in all formats.
  for (const format of ['cii', 'xrechnung-cii'] as const) {
    it(`${format}: Anlage und Verweis (BG-24) stehen in der XML, vor dem Projekt (BT-11)`, async () => {
      const r = await createEInvoice({
        data: {
          ...schlussrechnung,
          'BG-24': [
            { 'BT-122': 'Aufmaß-7', 'BT-123': 'Aufmaß', 'BT-124': 'https://example.org/a' },
          ],
        },
        format,
        validation: 'auto',
        attachments: [
          {
            filename: 'LV.pdf',
            contentType: 'application/pdf',
            content: Buffer.from('%PDF-1.7 LV'),
          },
        ],
      });
      const xml = xmlOf(r.file.base64);
      const docs = xml.match(
        /<ram:AdditionalReferencedDocument>[\s\S]*?<\/ram:AdditionalReferencedDocument>/g
      );
      expect(docs).toHaveLength(2);
      expect(docs![0]).toContain('<ram:IssuerAssignedID>Aufmaß-7</ram:IssuerAssignedID>');
      expect(docs![0]).toContain('<ram:URIID>https://example.org/a</ram:URIID>');
      expect(docs![1]).toContain('<ram:TypeCode>916</ram:TypeCode>');
      expect(docs![1]).toContain(
        `<ram:AttachmentBinaryObject mimeCode="application/pdf" filename="LV.pdf">${Buffer.from('%PDF-1.7 LV').toString('base64')}</ram:AttachmentBinaryObject>`
      );
      expect(xml.indexOf('<ram:AdditionalReferencedDocument>')).toBeLessThan(
        xml.indexOf('<ram:SpecifiedProcuringProject>')
      );
    }, 30_000);
  }

  it('Aktion: save_resource legt den Prüfbericht aus der Variablen ab, ohne ihn zum Download zu machen', async () => {
    validatorUrlMock.mockReturnValue('http://einvoice-validator:8080');
    validateMock.mockResolvedValue({
      ...parseValidatorReport(bericht('bericht-angenommen.xml')),
      accepted: true,
      reportXml: bericht('bericht-angenommen.xml'),
    });
    const ctx = actionCtx({ bt: normalfall });
    await runStep(
      eInvoiceStepSchema.parse({ type: 'e_invoice', sourceKey: 'bt', resultKey: 'erechnung' }),
      ctx
    );
    const step = saveResourceStepSchema.parse({
      type: 'save_resource',
      sourceKey: 'erechnung.reportFile',
      resultKey: 'bericht',
    });
    await runStep(step, ctx);
    expect(storeMock).toHaveBeenCalledWith(
      ctx.client,
      expect.objectContaining({
        appId: 4,
        filename: 'RE-2026-0101.pruefbericht.xml',
        mimeType: 'application/xml',
      })
    );
    expect((storeMock.mock.calls[0]![1] as { bytes: Buffer }).bytes.toString('utf8')).toContain(
      '<rep:accept'
    );
    expect(ctx.artifacts).toHaveLength(1); // only the invoice, no second download
    expect(ctx.vars['bericht']).toEqual({
      id: 9,
      url: '/api/resources/4/by-name/x',
      filename: 'x',
    });
  }, 30_000);

  it('Aktion: eine Liste statt einer Rechnung wird mit Hinweis auf den Pfad abgewiesen', async () => {
    const ctx = actionCtx({ rechnung: [{ bt: normalfall }] });
    const step = eInvoiceStepSchema.parse({ type: 'e_invoice', sourceKey: 'rechnung' });
    await expect(runStep(step, ctx)).rejects.toThrow(
      "e_invoice: vars.rechnung is a list of 1 rows — point sourceKey at one invoice (e.g. 'rechnung.0.<column>')"
    );
  });

  it('Workflow: die Rechnung geht als Datei-Hülle nach resultKey.file', async () => {
    const ctx = workflowCtx({ bt: JSON.stringify(paragraph13b) });
    const step = workflowEInvoiceStepSchema.parse({
      type: 'e_invoice',
      sourceKey: 'bt',
      format: 'cii',
      resultKey: 'r',
    });
    await getWorkflowStepHandler('e_invoice')!(step, ctx);
    const r = ctx.vars['r'] as { file: { base64: string; filename: string }; status: string };
    expect(r.status).toBe('not_checked');
    expect(r.file.filename).toBe('RE-2026-0102.xml');
    expect(xmlOf(r.file.base64)).toContain('VATEX-EU-AE');
  }, 30_000);
});
