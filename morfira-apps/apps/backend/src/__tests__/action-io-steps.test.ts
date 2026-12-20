import { describe, it, expect, vi, beforeEach } from 'vitest';
import type { PoolClient } from 'pg';
import {
  excelExportStepSchema,
  httpRequestStepSchema,
  pdfExportStepSchema,
  renderReportStepSchema,
  sendEmailStepSchema,
} from '@morfira/zod-schemas';

vi.mock('../db/pool.js', () => ({
  pool: { query: vi.fn(), connect: vi.fn(), on: vi.fn() },
  checkDbConnection: vi.fn().mockResolvedValue(true),
}));

// The SSRF guard resolves hostnames — keep tests offline with a deterministic public address.
vi.mock('node:dns/promises', () => ({
  lookup: vi.fn().mockResolvedValue([{ address: '93.184.216.34', family: 4 }]),
}));

// The report itself is the renderer's business — all that matters here is that the step fetches it in a test run too.
const renderReportMock = vi.fn().mockResolvedValue({
  filename: 'Rechnung.pdf',
  mimeType: 'application/pdf',
  base64: Buffer.from('%PDF-1.7').toString('base64'),
});
vi.mock('../services/report-service.js', () => ({ renderReport: renderReportMock }));

await import('../services/actions/steps-io.js'); // registers the handlers
await import('../services/actions/steps-report.js');
const { getStepHandler } = await import('../services/actions/registry.js');
const { DRY_RUN_MESSAGE_ID } = await import('../services/actions/steps-io.js');
const { buildSystemContextTree } = await import('../services/context.js');
type StepContext = import('../services/actions/types.js').StepContext;

function makeCtx(vars: Record<string, unknown>): StepContext {
  const context = buildSystemContextTree({ appId: 1, username: 'tester' });
  context.vars = vars;
  return {
    context,
    vars,
    isAdmin: false,
    dryRun: false,
    signal: new AbortController().signal,
    client: undefined as unknown as PoolClient,
    events: [],
    notifications: [],
    artifacts: [],
    invokeStack: [1],
  };
}

beforeEach(() => {
  delete process.env['SMTP_HOST'];
  vi.unstubAllGlobals();
});

describe('excel_export', () => {
  it('serializes vars rows into an .xlsx artifact', async () => {
    const ctx = makeCtx({ rows: [{ a: 1, b: 'x' }] });
    const step = excelExportStepSchema.parse({ type: 'excel_export', sourceKey: 'rows', filename: 'r.xlsx' });
    const out = await getStepHandler('excel_export')!(step, ctx);

    expect(out.output).toEqual({ rows: 1 });
    expect(ctx.artifacts).toHaveLength(1);
    expect(ctx.artifacts[0]!.filename).toBe('r.xlsx');
    expect(ctx.artifacts[0]!.mimeType).toContain('spreadsheetml');
    expect(ctx.artifacts[0]!.base64.startsWith('UEsD')).toBe(true); // ZIP magic (PK)
  });

  it('throws when the source var is not an array', async () => {
    const ctx = makeCtx({ rows: 'nope' });
    const step = excelExportStepSchema.parse({ type: 'excel_export', sourceKey: 'rows', filename: 'r.xlsx' });
    await expect(getStepHandler('excel_export')!(step, ctx)).rejects.toThrow();
  });
});

describe('pdf_export', () => {
  it('serializes vars rows into a .pdf artifact', async () => {
    const ctx = makeCtx({ rows: [{ a: 1 }] });
    const step = pdfExportStepSchema.parse({ type: 'pdf_export', sourceKey: 'rows', filename: 'r.pdf', title: 'Report' });
    const out = await getStepHandler('pdf_export')!(step, ctx);

    expect(out.output).toEqual({ rows: 1 });
    expect(ctx.artifacts[0]!.mimeType).toBe('application/pdf');
    expect(ctx.artifacts[0]!.base64.startsWith('JVBER')).toBe(true); // %PDF magic
  });
});

describe('http_request', () => {
  it('performs the request and parses a JSON body', async () => {
    const fetchMock = vi.fn().mockResolvedValue(
      new Response(JSON.stringify({ ok: 1 }), { status: 200, headers: { 'content-type': 'application/json' } })
    );
    vi.stubGlobal('fetch', fetchMock);
    const ctx = makeCtx({});
    const step = httpRequestStepSchema.parse({ type: 'http_request', method: 'GET', url: 'https://api.test/x' });

    const out = (await getStepHandler('http_request')!(step, ctx)).output as { status: number; body: unknown };

    expect(fetchMock).toHaveBeenCalledOnce();
    expect(out.status).toBe(200);
    expect(out.body).toEqual({ ok: 1 });
  });

  it('rejects non-http(s) URLs (SSRF-shape guard)', async () => {
    const ctx = makeCtx({});
    const step = httpRequestStepSchema.parse({ type: 'http_request', method: 'GET', url: 'ftp://internal/x' });
    await expect(getStepHandler('http_request')!(step, ctx)).rejects.toThrow();
  });
});

describe('dry-run (R4): side-effect steps describe, never perform', () => {
  it('http_request does not fetch and reports would', async () => {
    const fetchMock = vi.fn();
    vi.stubGlobal('fetch', fetchMock);
    const ctx = { ...makeCtx({}), dryRun: true };
    const step = httpRequestStepSchema.parse({ type: 'http_request', method: 'POST', url: 'https://api.test/x' });
    const out = (await getStepHandler('http_request')!(step, ctx)).output as { would: string; url: string };
    expect(fetchMock).not.toHaveBeenCalled();
    expect(out).toEqual({ would: 'http_request', method: 'POST', url: 'https://api.test/x' });
  });

  it('excel_export still produces its artifact — it writes nothing, a later attachment needs it (ADR 0322)', async () => {
    const ctx = { ...makeCtx({ rows: [{ a: 1 }] }), dryRun: true };
    const step = excelExportStepSchema.parse({ type: 'excel_export', sourceKey: 'rows', filename: 'r.xlsx' });
    const out = (await getStepHandler('excel_export')!(step, ctx)).output as { rows: number };
    expect(ctx.artifacts).toHaveLength(1);
    expect(ctx.artifacts[0]!.filename).toBe('r.xlsx');
    expect(out).toEqual({ rows: 1 });
  });
});

describe('dry-run: exports exist, so what follows them can be tried (ADR 0322)', () => {
  it('render_report renders — a ZUGFeRD invoice or a mail attachment needs the PDF', async () => {
    const ctx = { ...makeCtx({}), dryRun: true };
    const step = renderReportStepSchema.parse({ type: 'render_report', reportId: 7, filename: 'Rechnung.pdf' });
    await getStepHandler('render_report')!(step, ctx);
    expect(renderReportMock).toHaveBeenCalledTimes(1);
    expect(ctx.artifacts.map((a) => a.filename)).toEqual(['Rechnung.pdf']);
  });

  it('pdf_export → send_email with the export attached: the attachment resolves, nothing is sent', async () => {
    const ctx = { ...makeCtx({ rows: [{ a: 1 }] }), dryRun: true };
    const exportStep = pdfExportStepSchema.parse({ type: 'pdf_export', sourceKey: 'rows', filename: 'liste.pdf' });
    await getStepHandler('pdf_export')!(exportStep, ctx);
    const mail = sendEmailStepSchema.parse({
      type: 'send_email',
      to: 'k@example.de',
      subject: 's',
      body: 'b',
      attachments: [{ source: 'artifact' }],
    });
    // Until ADR 0322 this aborted with “no export” — although the real run would work.
    const out = (await getStepHandler('send_email')!(mail, ctx)).output;
    expect(out).toMatchObject({ would: 'send_email', attachments: ['liste.pdf'] });
  });
});

describe('send_email', () => {
  it('throws a clear error when SMTP is not configured', async () => {
    const ctx = makeCtx({});
    const step = sendEmailStepSchema.parse({ type: 'send_email', to: 'a@b.c', subject: 's', body: 'b' });
    await expect(getStepHandler('send_email')!(step, ctx)).rejects.toThrow(/SMTP/);
  });

  // ADR 0325 — test bench R1, run 398: the step after sending writes the proof to the
  // invoice (`versendet_am` ← `${vars.versand.sentAt}`). In the test run it was missing, and the run
  // failed with “invalid datetime”, where the real one would have succeeded.
  it('liefert im Probelauf einen Nachweis in der Gestalt des echten — ohne SMTP, ohne Versand', async () => {
    const ctx = { ...makeCtx({}), dryRun: true };
    const step = sendEmailStepSchema.parse({ type: 'send_email', to: 'a@b.c', subject: 's', body: 'b', resultKey: 'versand' });
    const out = (await getStepHandler('send_email')!(step, ctx)).output as Record<string, unknown>;
    expect(out).toMatchObject({ would: 'send_email', messageId: DRY_RUN_MESSAGE_ID, to: 'a@b.c', attachments: [] });
    expect(new Date(String(out['sentAt'])).toISOString()).toBe(out['sentAt']);
  });
});
