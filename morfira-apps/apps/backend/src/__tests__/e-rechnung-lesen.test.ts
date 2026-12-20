import { readFileSync } from 'node:fs';
import type { PoolClient } from 'pg';
import { describe, it, expect, vi, beforeEach } from 'vitest';
import { PDFDocument } from 'pdf-lib';
import { PDFParse } from 'pdf-parse';
import {
  E_INVOICE_FORMATS,
  eInvoiceReadStepSchema,
  eInvoiceSchema,
  workflowEInvoiceReadStepSchema,
  type EInvoiceInput,
} from '@morfira/zod-schemas';

import {
  gemischt,
  normalfall,
  paragraph13b,
  schlussrechnung,
} from './helpers/e-invoice-fixtures.js';
import { helveticaPdf, renderSichtteil } from './helpers/sichtteil.js';

/**
 * ADR 0319 — reading an incoming e-invoice.
 *
 * The strongest proof is the return path: every invoice that `e_invoice` produces in any of the
 * five formats is read back by `e_invoice_read` — with the same BT values, the same totals,
 * **without** an unread element and without a calculation warning. On top of that: foreign files
 * (KoSIT test suite, Mustang), foreign inputs that are rejected (DOCTYPE, ZUGFeRD 1.0, no PDF),
 * the validator's verdict as a finding instead of an abort, the checksum of the original, and the
 * view, which never evaluates foreign text.
 */

const { validatorUrlMock, validateMock, loadResourceMock } = vi.hoisted(() => ({
  validatorUrlMock: vi.fn<() => string | null>(),
  validateMock: vi.fn(),
  loadResourceMock: vi.fn(),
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
}));

const { createEInvoice } = await import('../services/e-invoice/index.js');
const { computeTotals } = await import('../services/e-invoice/compute.js');
const { readEInvoiceFile, readEInvoiceXml } = await import('../services/e-invoice/read/index.js');
const { receiveEInvoice } = await import('../services/e-invoice/receive.js');
const { fontsNotEmbedded } = await import('../services/e-invoice/pdf.js');
await import('../services/actions/steps-e-invoice.js');
await import('../services/workflows/engine.js');
const { runStep } = await import('./helpers/run-step.js');
const { getWorkflowStepHandler } = await import('../services/workflows/registry.js');
const { buildSystemContextTree } = await import('../services/context.js');
type StepContext = import('../services/actions/types.js').StepContext;
type WorkflowStepContext = import('../services/workflows/types.js').WorkflowStepContext;
type BtObject = import('../services/e-invoice/read/bt.js').BtObject;

const fixture = (name: string) =>
  readFileSync(new URL(`./helpers/eingang/${name}`, import.meta.url));
const pdfFile = (content: Buffer, filename = 'bericht.pdf') => ({
  filename,
  contentType: 'application/pdf',
  content,
});
const rules = (issues: Array<{ rule: string }>) => issues.map((i) => i.rule);
const sichtteil = await renderSichtteil();
const lv = await renderSichtteil('LV-2026-0110');

beforeEach(() => {
  validatorUrlMock.mockReset();
  validatorUrlMock.mockReturnValue(null);
  validateMock.mockReset();
  loadResourceMock.mockReset();
});

async function generate(
  data: EInvoiceInput,
  format: (typeof E_INVOICE_FORMATS)[number],
  attachments = false
) {
  const r = await createEInvoice({
    data,
    format,
    validation: 'auto',
    ...(format.startsWith('zugferd') ? { pdf: pdfFile(sichtteil) } : {}),
    ...(attachments ? { attachments: [pdfFile(lv, 'Leistungsverzeichnis.pdf')] } : {}),
  });
  return Buffer.from(r.file.base64, 'base64');
}

/** What the generator makes of the contract, in the reader's language — numbers instead of number strings. */
const n = (v: unknown) => (v === undefined ? undefined : Number(v));

describe('Rückweg: jede erzeugte Rechnung wird vollständig zurückgelesen', () => {
  const faelle: Record<string, EInvoiceInput> = {
    normalfall,
    paragraph13b,
    // With order number (BT-13) and project (BT-11): the library dropped both in `zugferd`.
    schlussrechnung: { ...schlussrechnung, 'BT-13': 'Bestellung 4711' },
    gemischt,
  };
  for (const [name, data] of Object.entries(faelle)) {
    for (const format of E_INVOICE_FORMATS) {
      it(`${name} als ${format}`, async () => {
        const withAttachment = name === 'schlussrechnung';
        const bytes = await generate(data, format, withAttachment);
        const read = await readEInvoiceFile(bytes);
        expect(read.kind).toBe('e-invoice');
        if (read.kind !== 'e-invoice') return;
        expect(read.syntax).toBe(format.endsWith('ubl') ? 'ubl' : 'cii');
        expect(read.container).toBe(format.startsWith('zugferd') ? 'pdf' : 'xml');
        // Nothing unread, no calculation warning: the reader understands everything the generator writes.
        expect(read.unread).toEqual([]);
        expect(read.issues).toEqual([]);

        const inv = eInvoiceSchema.parse(data);
        const got = read.invoice;
        for (const key of [
          'BT-1',
          'BT-2',
          'BT-3',
          'BT-5',
          'BT-9',
          'BT-10',
          'BT-11',
          'BT-12',
          'BT-13',
          'BT-27',
          'BT-31',
          'BT-34',
          'BT-35',
          'BT-37',
          'BT-38',
          'BT-40',
          'BT-41',
          'BT-42',
          'BT-43',
          'BT-44',
          'BT-47',
          'BT-48',
          'BT-49',
          'BT-50',
          'BT-52',
          'BT-53',
          'BT-55',
          'BT-72',
          'BT-81',
        ] as const) {
          expect(got[key], key).toEqual(inv[key]);
        }
        expect(got['BG-17']).toEqual(inv['BG-17']);
        const t = computeTotals(inv);
        expect(got['BT-106']).toBe(t.lineTotal);
        expect(got['BT-109']).toBe(t.taxExclusive);
        expect(got['BT-110']).toBe(t.tax);
        expect(got['BT-112']).toBe(t.taxInclusive);
        expect(got['BT-115']).toBe(t.payable);
        const lines = got['BG-25'] as BtObject[];
        expect(lines).toHaveLength(inv['BG-25'].length);
        inv['BG-25'].forEach((l, i) => {
          expect(lines[i]!['BT-126']).toBe(l['BT-126']);
          expect(lines[i]!['BT-153']).toBe(l['BT-153']);
          expect(lines[i]!['BT-129']).toBe(n(l['BT-129']));
          expect(lines[i]!['BT-130']).toBe(l['BT-130']);
          expect(lines[i]!['BT-146']).toBe(n(l['BT-146']));
          expect(lines[i]!['BT-151']).toBe(l['BT-151']);
        });
        if (withAttachment) {
          expect(read.attachments).toHaveLength(1);
          expect(Buffer.from(read.attachments[0]!.base64, 'base64').equals(lv)).toBe(true);
          expect(read.attachments[0]).toMatchObject({
            filename: 'Leistungsverzeichnis.pdf',
            mimeType: 'application/pdf',
          });
        }
      }, 30_000);
    }
  }
});

describe('fremde Rechnungen', () => {
  it('KoSIT 01.01a: UBL und CII derselben Rechnung ergeben dieselben BT-Werte', () => {
    const ubl = readEInvoiceXml(fixture('01.01a-INVOICE_ubl.xml'));
    const cii = readEInvoiceXml(fixture('01.01a-INVOICE_uncefact.xml'));
    expect(ubl.kind).toBe('e-invoice');
    expect(cii.kind).toBe('e-invoice');
    if (ubl.kind !== 'e-invoice' || cii.kind !== 'e-invoice') return;
    // The specification (BT-23/24) names each syntax differently — the rest must be the same.
    const strip = (o: BtObject) => {
      const rest = { ...o };
      delete rest['BT-24'];
      delete rest['BT-23'];
      return rest;
    };
    expect(strip(ubl.invoice)).toEqual(strip(cii.invoice));
    expect(ubl.standard).toBe('XRechnung');
    expect(ubl.unread).toEqual([]);
    expect(cii.unread).toEqual([]);
    expect(ubl.issues).toEqual([]);
  });

  it('KoSIT 01.05 (Mindestumfang) liest sich in beiden Syntaxen ohne Rest', () => {
    for (const f of ['01.05_minimal_test_ubl.xml', '01.05_minimal_test_uncefact.xml']) {
      const r = readEInvoiceXml(fixture(f));
      expect(r.kind, f).toBe('e-invoice');
      if (r.kind === 'e-invoice') {
        expect(r.unread, f).toEqual([]);
        for (const k of ['BT-1', 'BT-2', 'BT-3', 'BT-5', 'BT-27', 'BT-44', 'BT-112', 'BT-115'])
          expect(r.invoice[k], `${f} ${k}`).toBeDefined();
      }
    }
  });

  it('ein fremdes ZUGFeRD-PDF (Mustang): factur-x.xml wird gefunden und gelesen', async () => {
    const r = await readEInvoiceFile(fixture('EN16931_Einfach.pdf'));
    expect(r).toMatchObject({
      kind: 'e-invoice',
      container: 'pdf',
      embeddedName: 'factur-x.xml',
      syntax: 'cii',
      standard: 'EN 16931',
    });
  });

  it('eine UBL-Gutschrift wird als Gutschrift erkannt; ohne EN-16931-Kennung steht der Rest als ungelesen da', () => {
    const r = readEInvoiceXml(fixture('ubl-creditnote.xml'));
    expect(r.kind).toBe('e-invoice');
    if (r.kind !== 'e-invoice') return;
    expect(r.documentType).toBe('credit-note');
    expect(r.unread.length).toBeGreaterThan(0);
    expect(rules(r.issues)).toContain('MORFIRA-READ-UNREAD');
  });
});

describe('was keine E-Rechnung ist, ist kein Fehler — aber auch kein Durchschlupf', () => {
  it('PDF ohne eingebettete Rechnung', async () => {
    expect(await readEInvoiceFile(await helveticaPdf())).toMatchObject({
      kind: 'none',
      container: 'pdf',
      reason: 'the PDF carries no embedded invoice XML',
    });
  });

  it('ZUGFeRD 1.0 wird erkannt und nicht gelesen', () => {
    const xml = Buffer.from(
      '<?xml version="1.0"?><rsm:CrossIndustryDocument xmlns:rsm="urn:ferd:CrossIndustryDocument:invoice:1p0"><rsm:X>1</rsm:X></rsm:CrossIndustryDocument>'
    );
    expect(readEInvoiceXml(xml)).toMatchObject({
      kind: 'none',
      reason: expect.stringContaining('ZUGFeRD 1.0'),
    });
  });

  it('DOCTYPE und Entitäten werden abgewiesen (Entitäten-Bombe, externe Bezüge)', () => {
    const bomb = Buffer.from(
      '<?xml version="1.0"?><!DOCTYPE r [<!ENTITY a "aaaa"><!ENTITY b "&a;&a;&a;">]><Invoice xmlns="urn:oasis:names:specification:ubl:schema:xsd:Invoice-2"><ID>&b;</ID></Invoice>'
    );
    expect(readEInvoiceXml(bomb)).toMatchObject({
      kind: 'none',
      reason: expect.stringContaining('DOCTYPE'),
    });
    const external = Buffer.from(
      '<?xml version="1.0"?><!DOCTYPE r SYSTEM "file:///etc/passwd"><Invoice/>'
    );
    expect(readEInvoiceXml(external)).toMatchObject({ kind: 'none' });
  });

  it('kaputtes XML, ein fremdes Wurzelelement, eine Textdatei', async () => {
    expect(readEInvoiceXml(Buffer.from('<Invoice><ID>1</Invoice>'))).toMatchObject({
      kind: 'none',
    });
    expect(readEInvoiceXml(Buffer.from('<Order xmlns="urn:x"><ID>1</ID></Order>'))).toMatchObject({
      kind: 'none',
      reason: expect.stringContaining('no CII or UBL'),
    });
    // Right name, wrong namespace: the prefix alone does not decide.
    expect(
      readEInvoiceXml(Buffer.from('<Invoice xmlns="urn:x"><ID>1</ID></Invoice>'))
    ).toMatchObject({ kind: 'none' });
    expect(await readEInvoiceFile(Buffer.from('Rechnung Nr. 1'))).toMatchObject({
      kind: 'none',
      container: 'other',
    });
  });
});

describe('der Leser prüft nach, was die Rechnung behauptet', () => {
  it('ein falscher Zahlbetrag fällt auf (BR-CO-16), gelesen wird trotzdem', async () => {
    const xml = (await generate(normalfall, 'xrechnung-cii')).toString('utf8');
    const tampered = xml.replace(
      '<ram:DuePayableAmount>2455.33</ram:DuePayableAmount>',
      '<ram:DuePayableAmount>2555.33</ram:DuePayableAmount>'
    );
    expect(tampered).not.toBe(xml);
    const r = readEInvoiceXml(Buffer.from(tampered));
    expect(r.kind).toBe('e-invoice');
    if (r.kind === 'e-invoice') {
      expect(rules(r.issues)).toEqual(['BR-CO-16']);
      expect(r.invoice['BT-115']).toBe(2555.33);
    }
  });

  it('was der Leser nicht kennt, steht als ungelesen da — mit Pfad', async () => {
    const xml = (await generate(normalfall, 'cii')).toString('utf8');
    const extra = xml.replace(
      '</ram:ApplicableHeaderTradeAgreement>',
      '<ram:Unbekannt>wichtig</ram:Unbekannt></ram:ApplicableHeaderTradeAgreement>'
    );
    const r = readEInvoiceXml(Buffer.from(extra));
    if (r.kind !== 'e-invoice') throw new Error(r.reason);
    expect(r.unread).toEqual([
      'CrossIndustryInvoice/SupplyChainTradeTransaction/ApplicableHeaderTradeAgreement/Unbekannt',
    ]);
    expect(rules(r.issues)).toEqual(['MORFIRA-READ-UNREAD']);
  });
});

describe('receiveEInvoice: Urteil, Prüfsumme, Ansicht', () => {
  const xmlFile = async (format: (typeof E_INVOICE_FORMATS)[number] = 'xrechnung-cii') => ({
    filename: 'eingang.xml',
    contentType: 'application/xml',
    content: await generate(normalfall, format),
  });

  it('ohne Prüfdienst: gelesen, „nicht geprüft“', async () => {
    const r = await receiveEInvoice({ file: await xmlFile(), validation: 'auto' });
    expect(r).toMatchObject({
      kind: 'e-invoice',
      status: 'not_checked',
      invoiceNumber: 'RE-2026-0101',
      payable: 2455.33,
      currency: 'EUR',
    });
    expect(rules(r.issues)).toEqual(['MORFIRA-NOT-CHECKED']);
  });

  it('abgelehnt ist ein Befund, kein Abbruch — die Rechnung ist gelesen', async () => {
    // Generate first (without validator), then enable the validator for reading.
    const file = await xmlFile();
    validatorUrlMock.mockReturnValue('http://einvoice-validator:8080');
    validateMock.mockResolvedValue({
      accepted: false,
      engine: 'KoSIT Validator 1.6.3',
      scenario: 'XRechnung CII',
      issues: [
        { level: 'error', rule: 'BR-DE-15', bt: ['BT-10'], message: 'x', source: 'validator' },
      ],
      reportXml: '<rep:report/>',
    });
    const r = await receiveEInvoice({ file, validation: 'required' });
    expect(r).toMatchObject({
      kind: 'e-invoice',
      status: 'invalid',
      checkedBy: 'KoSIT Validator 1.6.3',
    });
    if (r.kind === 'e-invoice') expect(r.reportFile?.filename).toBe('eingang.pruefbericht.xml');
  });

  it('ohne passendes Szenario: nicht geprüft, nicht „ungültig“', async () => {
    const file = await xmlFile();
    validatorUrlMock.mockReturnValue('http://einvoice-validator:8080');
    validateMock.mockResolvedValue({
      accepted: false,
      engine: 'KoSIT',
      scenario: null,
      issues: [],
      reportXml: '<r/>',
    });
    const r = await receiveEInvoice({ file, validation: 'auto' });
    expect(r).toMatchObject({ status: 'not_checked' });
    expect(rules(r.issues)).toContain('MORFIRA-NO-SCENARIO');
  });

  it('`required` ohne Prüfdienst bricht ab, `off` fragt gar nicht', async () => {
    const file = await xmlFile();
    await expect(receiveEInvoice({ file, validation: 'required' })).rejects.toThrow(
      /no validator is set up/
    );
    validatorUrlMock.mockReturnValue('http://einvoice-validator:8080');
    const r = await receiveEInvoice({ file, validation: 'off' });
    expect(r).toMatchObject({ status: 'not_checked', issues: [] });
    expect(validateMock).not.toHaveBeenCalled();
  });

  it('das Original: Prüfsumme genannt, Abweichung zur gespeicherten ist ein Fehler-Hinweis', async () => {
    const file = await xmlFile();
    const ok = await receiveEInvoice({ file, validation: 'off' });
    expect(ok.sha256).toMatch(/^[0-9a-f]{64}$/);
    const same = await receiveEInvoice({ file, validation: 'off', storedSha256: ok.sha256 });
    expect(same.issues).toEqual([]);
    const changed = await receiveEInvoice({
      file,
      validation: 'off',
      storedSha256: 'a'.repeat(64),
    });
    expect(rules(changed.issues)).toEqual(['MORFIRA-READ-CHECKSUM']);
  });

  it('die Ansicht: eingebettete Schrift, und fremder Text wird nie als Platzhalter ausgewertet', async () => {
    const data = { ...normalfall, 'BT-27': 'Dachdeckerei ${vars.geheim} GmbH' };
    const content = await generate(data, 'xrechnung-ubl');
    const r = await receiveEInvoice({
      file: { filename: 'x.xml', contentType: 'application/xml', content },
      validation: 'off',
      render: true,
    });
    if (r.kind !== 'e-invoice') throw new Error('not read');
    const pdf = Buffer.from(r.view!.base64, 'base64');
    expect(fontsNotEmbedded(await PDFDocument.load(pdf))).toEqual([]);
    const text = (await new PDFParse({ data: new Uint8Array(pdf) }).getText()).text;
    expect(text).toContain('Dachdeckerei ${vars.geheim} GmbH');
    expect(text).toContain('2.455,33 EUR');
    expect(text).toContain('RE-2026-0101');
    expect(r.view!.filename).toBe('x.ansicht.pdf');
  }, 30_000);

  it('keine E-Rechnung: Prüfsumme trotzdem, kein Prüfdienst-Aufruf', async () => {
    validatorUrlMock.mockReturnValue('http://einvoice-validator:8080');
    const r = await receiveEInvoice({
      file: pdfFile(await helveticaPdf(), 'scan.pdf'),
      validation: 'required',
    });
    expect(r).toMatchObject({ kind: 'none', filename: 'scan.pdf' });
    expect(validateMock).not.toHaveBeenCalled();
  });
});

describe('Schritt e_invoice_read in Aktion und Workflow', () => {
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

  it('Aktion: liest eine gespeicherte Ressource, vergleicht ihre Prüfsumme, die Ansicht wird Download', async () => {
    const bytes = await generate(normalfall, 'zugferd');
    loadResourceMock.mockResolvedValue({
      bytes,
      mimeType: 'application/pdf',
      filename: 'eingang.pdf',
      sha256: 'b'.repeat(64),
    });
    const ctx = actionCtx({ id: 17 });
    const step = eInvoiceReadStepSchema.parse({
      type: 'e_invoice_read',
      file: { source: 'resource', resourceId: '${vars.id}' },
      render: true,
      resultKey: 'eingang',
    });
    const out = await runStep(step, ctx);
    expect(loadResourceMock).toHaveBeenCalledWith(ctx.client, 4, 17);
    expect(out.output).toMatchObject({
      kind: 'e-invoice',
      invoiceNumber: 'RE-2026-0101',
      payable: 2455.33,
    });
    expect(ctx.vars['eingang']).toBe(out.value);
    expect(rules((out.value as { issues: Array<{ rule: string }> }).issues)).toContain(
      'MORFIRA-READ-CHECKSUM'
    );
    expect(ctx.artifacts.map((a) => a.filename)).toEqual(['eingang.ansicht.pdf']);
    // The log stays small: no invoice, no attachments, no view.
    expect(JSON.stringify(out.output).length).toBeLessThan(300);
  }, 30_000);

  it('Aktion: keine E-Rechnung — kein Abbruch, `kind: none` für die Verzweigung zu OCR', async () => {
    const ctx = actionCtx({
      datei: {
        base64: (await helveticaPdf()).toString('base64'),
        mimeType: 'application/pdf',
        filename: 'scan.pdf',
      },
    });
    const step = eInvoiceReadStepSchema.parse({
      type: 'e_invoice_read',
      file: { source: 'var', sourceKey: 'datei' },
      resultKey: 'eingang',
    });
    const out = await runStep(step, ctx);
    expect(ctx.vars['eingang']).toMatchObject({ kind: 'none', filename: 'scan.pdf' });
    expect(out.output).toMatchObject({ kind: 'none' });
  });

  it('Workflow: Ressource aus der Ziel-App, Ergebnis mit Ansicht in der Variablen', async () => {
    const bytes = await generate(paragraph13b, 'xrechnung-ubl');
    loadResourceMock.mockResolvedValue({
      bytes,
      mimeType: 'application/xml',
      filename: 'x.xml',
      sha256: null,
    });
    const vars: Record<string, unknown> = { resourceId: 9 };
    const context = buildSystemContextTree({
      appId: 0,
      username: 'system:workflow',
      isAdmin: true,
    });
    context.vars = vars;
    const ctx: WorkflowStepContext = {
      context,
      vars,
      username: 'system:workflow',
      workflowId: 1,
      runId: 1,
      callStack: [1],
      signal: new AbortController().signal,
      events: [],
    };
    const step = workflowEInvoiceReadStepSchema.parse({
      type: 'e_invoice_read',
      targetAppId: 4,
      file: { source: 'resource', resourceId: '${vars.resourceId}' },
      validation: 'off',
      render: true,
      resultKey: 'r',
    });
    await getWorkflowStepHandler('e_invoice_read')!(step, ctx);
    expect(ctx.vars['r']).toMatchObject({
      kind: 'e-invoice',
      syntax: 'ubl',
      invoiceNumber: 'RE-2026-0102',
      view: { mimeType: 'application/pdf' },
    });
    expect(loadResourceMock.mock.calls[0]![1]).toBe(4);
  }, 30_000);
});
