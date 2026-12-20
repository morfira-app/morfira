import type { PoolClient } from 'pg';
import { describe, it, expect, vi, beforeEach } from 'vitest';
import {
  PDFDict,
  PDFDocument,
  PDFName,
  PDFRawStream,
  PDFString,
  PDFHexString,
  decodePDFRawStream,
} from 'pdf-lib';
import {
  E_INVOICE_FORMATS,
  eInvoiceStepSchema,
  isPdfEInvoiceFormat,
  workflowEInvoiceStepSchema,
} from '@morfira/zod-schemas';

import { normalfall, schlussrechnung } from './helpers/e-invoice-fixtures.js';
import { helveticaPdf, renderSichtteil } from './helpers/sichtteil.js';

/**
 * ADR 0318 — ZUGFeRD: the `e_invoice` step turns a report into a PDF/A-3 with embedded
 * XML (`zugferd` → `factur-x.xml`, `zugferd-xrechnung` → `xrechnung.xml`).
 *
 * What is checked is what the step is responsible for: that the visual part is recognized up front
 * as PDF/A-capable or rejected (embedded fonts, no password protection), that the XML really is in
 * the PDF and **that one** goes to the validator, that attachments end up in XML and PDF, and that
 * in the action the report is replaced by the invoice instead of lying next to it. veraPDF checks
 * PDF/A itself in CI (`scripts/check-zugferd-pdfa.sh`) — a unit test cannot do that.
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

const { createEInvoice, EInvoiceError } = await import('../services/e-invoice/index.js');
const { E_INVOICE_FORMAT_TRAITS } = await import('../services/e-invoice/formats.js');
const { embeddedFiles, fontsNotEmbedded, inspectVisualPdf } =
  await import('../services/e-invoice/pdf.js');
await import('../services/actions/steps-e-invoice.js');
await import('../services/workflows/engine.js');
const { runStep } = await import('./helpers/run-step.js');
const { getWorkflowStepHandler } = await import('../services/workflows/registry.js');
const { buildSystemContextTree } = await import('../services/context.js');
type StepContext = import('../services/actions/types.js').StepContext;
type WorkflowStepContext = import('../services/workflows/types.js').WorkflowStepContext;

const sichtteil = await renderSichtteil();
const helvetica = await helveticaPdf();
const asAttachment = (content: Buffer, filename = 'RE-2026-0101.pdf') => ({
  filename,
  contentType: 'application/pdf',
  content,
});
const rules = (issues: Array<{ rule: string }>) => issues.map((i) => i.rule);

async function openPdf(base64: string) {
  return PDFDocument.load(Buffer.from(base64, 'base64'), { updateMetadata: false });
}
function xmpOf(doc: PDFDocument): string {
  const stream = doc.catalog.lookup(PDFName.of('Metadata'));
  if (!(stream instanceof PDFRawStream)) throw new Error('no XMP metadata');
  return Buffer.from(decodePDFRawStream(stream).decode()).toString('utf8');
}
function infoTitle(doc: PDFDocument): string | undefined {
  const info = doc.context.lookup(doc.context.trailerInfo.Info, PDFDict);
  const t = info.lookup(PDFName.of('Title'));
  return t instanceof PDFString || t instanceof PDFHexString ? t.decodeText() : undefined;
}

beforeEach(() => {
  validatorUrlMock.mockReset();
  validatorUrlMock.mockReturnValue(null);
  validateMock.mockReset();
  loadResourceMock.mockReset();
});

describe('Formate', () => {
  it('jedes Format hat Eigenschaften, und genau die PDF-Formate betten eine XML ein', () => {
    for (const f of E_INVOICE_FORMATS) {
      expect(E_INVOICE_FORMAT_TRAITS[f], f).toBeDefined();
      expect(Boolean(E_INVOICE_FORMAT_TRAITS[f].embeddedXml), f).toBe(isPdfEInvoiceFormat(f));
    }
  });
});

describe('Sichtteil vorab prüfen', () => {
  it('der Bericht mit eingebetteter Schrift taugt', async () => {
    expect(await inspectVisualPdf(sichtteil, 'bericht.pdf')).toEqual([]);
    expect(fontsNotEmbedded(await PDFDocument.load(sichtteil))).toEqual([]);
  });

  it('ein PDF in Helvetica (nur genannt, nicht eingebettet) wird mit der PDF/A-Regel abgewiesen', async () => {
    const issues = await inspectVisualPdf(helvetica, 'alt.pdf');
    expect(rules(issues)).toEqual(['PDFA-6.2.11.4.1']);
    expect(issues[0]!.message).toContain('Helvetica');
  });

  it('kein PDF und ein verschlüsseltes PDF werden abgewiesen', async () => {
    expect(rules(await inspectVisualPdf(Buffer.from('<xml/>'), 'x.xml'))).toEqual([
      'MORFIRA-PDF-INVALID',
    ]);
    const doc = await PDFDocument.load(sichtteil);
    doc.context.trailerInfo.Encrypt = doc.context.register(doc.context.obj({ Filter: 'Standard' }));
    const verschluesselt = Buffer.from(await doc.save());
    expect(rules(await inspectVisualPdf(verschluesselt, 'geheim.pdf'))).toEqual([
      'MORFIRA-PDF-ENCRYPTED',
    ]);
  });
});

describe('createEInvoice als ZUGFeRD', () => {
  it('zugferd: PDF/A-3 mit factur-x.xml, Titel deutsch, alle Schriften eingebettet', async () => {
    const r = await createEInvoice({
      data: normalfall,
      format: 'zugferd',
      validation: 'auto',
      pdf: asAttachment(sichtteil),
    });
    expect(r.status).toBe('not_checked');
    expect(r.file).toMatchObject({ filename: 'RE-2026-0101.pdf', mimeType: 'application/pdf' });
    const doc = await openPdf(r.file.base64);
    const files = embeddedFiles(doc);
    expect([...files.keys()]).toEqual(['factur-x.xml']);
    const xml = files.get('factur-x.xml')!.toString('utf8');
    expect(xml).toContain('<ram:ID>RE-2026-0101</ram:ID>');
    expect(xml).toContain('<ram:ID>urn:cen.eu:en16931:2017</ram:ID>');
    expect(xml).toContain('<ram:DuePayableAmount>2455.33</ram:DuePayableAmount>');
    const xmp = xmpOf(doc);
    expect(xmp).toContain('<pdfaid:part>3</pdfaid:part>');
    expect(xmp).toContain('<fx:ConformanceLevel>EN 16931</fx:ConformanceLevel>');
    expect(infoTitle(doc)).toBe('Rechnung RE-2026-0101');
    expect(fontsNotEmbedded(doc)).toEqual([]);
  }, 30_000);

  it('zugferd-xrechnung: xrechnung.xml mit XRechnung-Kennung und den deutschen Pflichtangaben', async () => {
    const r = await createEInvoice({
      data: normalfall,
      format: 'zugferd-xrechnung',
      validation: 'auto',
      pdf: asAttachment(sichtteil),
    });
    const files = embeddedFiles(await openPdf(r.file.base64));
    expect([...files.keys()]).toEqual(['xrechnung.xml']);
    expect(files.get('xrechnung.xml')!.toString('utf8')).toContain(
      'urn:xeinkauf.de:kosit:xrechnung_3.0'
    );
  }, 30_000);

  it('die XRechnung-Vorprüfung gilt auch im PDF', async () => {
    const data = { ...normalfall, 'BT-10': undefined };
    const err = await createEInvoice({
      data,
      format: 'zugferd-xrechnung',
      validation: 'auto',
      pdf: asAttachment(sichtteil),
    }).catch((e: unknown) => e);
    expect(err).toBeInstanceOf(EInvoiceError);
    expect(rules((err as InstanceType<typeof EInvoiceError>).issues)).toEqual(['BR-DE-15']);
  });

  it('der Prüfdienst bekommt genau die XML, die im PDF steckt', async () => {
    validatorUrlMock.mockReturnValue('http://einvoice-validator:8080');
    validateMock.mockResolvedValue({
      accepted: true,
      engine: 'KoSIT Validator 1.6.3',
      scenario: 'EN16931 CII',
      issues: [],
      reportXml: '<rep:report/>',
    });
    const r = await createEInvoice({
      data: normalfall,
      format: 'zugferd',
      validation: 'required',
      pdf: asAttachment(sichtteil),
    });
    expect(r.status).toBe('valid');
    const embedded = embeddedFiles(await openPdf(r.file.base64)).get('factur-x.xml')!;
    expect(validateMock).toHaveBeenCalledWith(
      'http://einvoice-validator:8080',
      embedded.toString('utf8')
    );
    expect(r.reportFile!.filename).toBe('RE-2026-0101.pruefbericht.xml');
  }, 30_000);

  it('Anlagen stehen in der XML (BG-24) und als Datei im PDF', async () => {
    const lv = await renderSichtteil('LV-2026-0110');
    const r = await createEInvoice({
      data: schlussrechnung,
      format: 'zugferd',
      validation: 'auto',
      pdf: asAttachment(sichtteil, 'RE-2026-0110.pdf'),
      attachments: [asAttachment(lv, 'Leistungsverzeichnis.pdf')],
    });
    const files = embeddedFiles(await openPdf(r.file.base64));
    expect([...files.keys()].sort()).toEqual(['Leistungsverzeichnis.pdf', 'factur-x.xml']);
    expect(files.get('Leistungsverzeichnis.pdf')!.equals(lv)).toBe(true);
    const xml = files.get('factur-x.xml')!.toString('utf8');
    // In the XML exactly once (BG-24 with content) — whoever reads only the XML has the attachment too.
    expect(xml.match(/filename="Leistungsverzeichnis.pdf"/g)).toHaveLength(1);
    expect(xml).toContain(lv.toString('base64').slice(0, 200));
    // A1 applies in the PDF too: CII carries only the last partial invoice.
    expect(rules(r.issues)).toContain('MORFIRA-CII-BG3');
  }, 30_000);

  it('ohne Sichtteil: Abbruch mit Hinweis auf render_report', async () => {
    await expect(
      createEInvoice({ data: normalfall, format: 'zugferd', validation: 'auto' })
    ).rejects.toThrow(/MORFIRA-PDF-MISSING: format 'zugferd' embeds the invoice in a PDF/);
  });

  it('ein Sichtteil in Helvetica bricht ab — auch eine Freigabe hilft nicht', async () => {
    const err = await createEInvoice({
      data: normalfall,
      format: 'zugferd',
      validation: 'auto',
      allowRules: ['PDFA-6.2.11.4.1'],
      pdf: asAttachment(helvetica),
    }).catch((e: unknown) => e);
    expect(err).toBeInstanceOf(EInvoiceError);
    expect((err as Error).message).toMatch(/^e_invoice: the visual part cannot become PDF\/A-3/);
  });

  it('ein Sichtteil bei einem XML-Format wird nicht still verworfen, sondern gemeldet', async () => {
    const r = await createEInvoice({
      data: normalfall,
      format: 'cii',
      validation: 'auto',
      pdf: asAttachment(sichtteil),
    });
    expect(r.file.mimeType).toBe('application/xml');
    expect(rules(r.issues)).toContain('MORFIRA-PDF-IGNORED');
  }, 30_000);
});

describe('Schritt e_invoice mit Sichtteil', () => {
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
  const bericht = () => ({
    filename: 'Rechnung.pdf',
    mimeType: 'application/pdf',
    base64: sichtteil.toString('base64'),
  });

  it('Aktion: der Bericht aus render_report wird durch die Rechnung ersetzt — ein Download, nicht zwei', async () => {
    const ctx = actionCtx({ bt: normalfall });
    ctx.artifacts.push(bericht());
    const step = eInvoiceStepSchema.parse({
      type: 'e_invoice',
      sourceKey: 'bt',
      format: 'zugferd',
      pdf: { source: 'artifact' },
      resultKey: 'erechnung',
    });
    const out = await runStep(step, ctx);
    expect(ctx.artifacts).toHaveLength(1);
    expect(ctx.artifacts[0]).toMatchObject({
      filename: 'RE-2026-0101.pdf',
      mimeType: 'application/pdf',
    });
    expect(ctx.artifacts[0]!.base64).not.toBe(sichtteil.toString('base64'));
    expect(out.output).toMatchObject({ status: 'not_checked', filename: 'RE-2026-0101.pdf' });
  }, 30_000);

  it('Aktion: mit artifactIndex wird genau dieser Export ersetzt, die anderen bleiben', async () => {
    const ctx = actionCtx({ bt: normalfall });
    ctx.artifacts.push(bericht(), {
      filename: 'liste.xlsx',
      mimeType: 'application/x',
      base64: 'AA==',
    });
    const step = eInvoiceStepSchema.parse({
      type: 'e_invoice',
      sourceKey: 'bt',
      format: 'zugferd',
      pdf: { source: 'artifact', artifactIndex: 0 },
    });
    await runStep(step, ctx);
    expect(ctx.artifacts.map((a) => a.filename)).toEqual(['RE-2026-0101.pdf', 'liste.xlsx']);
  }, 30_000);

  it('Aktion: ein Sichtteil aus einer gespeicherten Datei bleibt, die Rechnung kommt dazu', async () => {
    loadResourceMock.mockResolvedValue({
      bytes: sichtteil,
      mimeType: 'application/pdf',
      filename: 'vorlage.pdf',
    });
    const ctx = actionCtx({ bt: normalfall });
    const step = eInvoiceStepSchema.parse({
      type: 'e_invoice',
      sourceKey: 'bt',
      format: 'zugferd',
      pdf: { source: 'resource', resourceId: '17' },
    });
    await runStep(step, ctx);
    expect(ctx.artifacts.map((a) => a.filename)).toEqual(['RE-2026-0101.pdf']);
    expect(loadResourceMock).toHaveBeenCalledWith(ctx.client, 4, 17);
  }, 30_000);

  it('Workflow: der Sichtteil kommt aus der Variablen von render_report', async () => {
    const vars: Record<string, unknown> = { bt: normalfall, bericht: bericht() };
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
    const step = workflowEInvoiceStepSchema.parse({
      type: 'e_invoice',
      sourceKey: 'bt',
      format: 'zugferd-xrechnung',
      pdf: { source: 'var', sourceKey: 'bericht' },
      resultKey: 'r',
    });
    await getWorkflowStepHandler('e_invoice')!(step, ctx);
    const r = ctx.vars['r'] as { file: { filename: string; mimeType: string; base64: string } };
    expect(r.file).toMatchObject({ filename: 'RE-2026-0101.pdf', mimeType: 'application/pdf' });
    expect([...embeddedFiles(await openPdf(r.file.base64)).keys()]).toEqual(['xrechnung.xml']);
  }, 30_000);
});
