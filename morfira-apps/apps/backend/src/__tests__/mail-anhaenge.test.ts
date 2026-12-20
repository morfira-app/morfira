import { describe, it, expect, vi, beforeEach } from 'vitest';
import type { PoolClient } from 'pg';
import { sendEmailStepSchema, workflowSendEmailStepSchema } from '@morfira/zod-schemas';

/**
 * ADR 0313: `send_email` with attachments and proof of delivery.
 *
 * Until 2026-10 the step had no notion of an attachment; “Rechnung als PDF an den Kunden” (invoice
 * as PDF to the customer) did not work, although the help of `render_report` named exactly that as
 * its neighbor. What is checked: what arrives on send (nodemailer gets name, type, bytes), where it
 * may come from (resource of the app, variable, export of this run) and what happens when a source is
 * missing: a message, not an empty mail.
 */

const { sendEmailMock, loadResourceMock } = vi.hoisted(() => ({
  sendEmailMock: vi.fn(),
  loadResourceMock: vi.fn(),
}));

vi.mock('../db/pool.js', () => ({
  pool: { query: vi.fn(), connect: vi.fn(), on: vi.fn() },
  queryReadOnly: vi.fn(),
  checkDbConnection: vi.fn().mockResolvedValue(true),
}));
vi.mock('../services/email.js', async (importOriginal) => ({
  ...(await importOriginal<typeof import('../services/email.js')>()),
  sendEmail: sendEmailMock,
}));
vi.mock('../services/resource-storage.js', async (importOriginal) => ({
  ...(await importOriginal<typeof import('../services/resource-storage.js')>()),
  loadResourceBytes: loadResourceMock,
}));

const { resolveEmailAttachments, mailFilename, MAX_EMAIL_ATTACHMENT_BYTES } =
  await import('../services/email-attachments.js');
await import('../services/actions/steps-io.js');
await import('../services/workflows/engine.js');
const { runStep } = await import('./helpers/run-step.js');
const { getWorkflowStepHandler } = await import('../services/workflows/registry.js');
const { buildSystemContextTree } = await import('../services/context.js');
type StepContext = import('../services/actions/types.js').StepContext;
type WorkflowStepContext = import('../services/workflows/types.js').WorkflowStepContext;

const PDF = Buffer.from('%PDF-1.7 Rechnung');
const pdfEnvelope = {
  base64: PDF.toString('base64'),
  mimeType: 'application/pdf',
  filename: 'r.pdf',
};

function actionCtx(vars: Record<string, unknown>, dryRun = false): StepContext {
  const context = buildSystemContextTree({ appId: 4, username: 'buero' });
  context.vars = vars;
  return {
    context,
    vars,
    isAdmin: false,
    dryRun,
    signal: new AbortController().signal,
    client: { query: vi.fn() } as unknown as PoolClient,
    events: [],
    notifications: [],
    artifacts: [],
    invokeStack: [1],
  };
}

function workflowCtx(vars: Record<string, unknown>): WorkflowStepContext {
  const context = buildSystemContextTree({ appId: 0, username: 'system:workflow', isAdmin: true });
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

beforeEach(() => {
  sendEmailMock.mockReset();
  sendEmailMock.mockResolvedValue({ messageId: '<m1@morfira>' });
  loadResourceMock.mockReset();
});

describe('resolveEmailAttachments', () => {
  const src = (over: Partial<Parameters<typeof resolveEmailAttachments>[1]> = {}) => ({
    vars: {},
    resolve: (t: string) => t.replace('${vars.nr}', '4711'),
    ...over,
  });

  it('holt eine Datei-Hülle aus einer Variablen und übernimmt Name und Typ', async () => {
    const out = await resolveEmailAttachments(
      [{ source: 'var', sourceKey: 'bericht' }],
      src({ vars: { bericht: pdfEnvelope } })
    );
    expect(out).toEqual([{ filename: 'r.pdf', contentType: 'application/pdf', content: PDF }]);
  });

  it('setzt einen eigenen Namen mit Token ein', async () => {
    const out = await resolveEmailAttachments(
      [{ source: 'var', sourceKey: 'bericht', filename: 'Rechnung-${vars.nr}.pdf' }],
      src({ vars: { bericht: pdfEnvelope } })
    );
    expect(out[0]!.filename).toBe('Rechnung-4711.pdf');
  });

  it('nimmt ohne Index den zuletzt erzeugten Export', async () => {
    const out = await resolveEmailAttachments(
      [{ source: 'artifact' }],
      src({
        artifacts: [
          { filename: 'liste.xlsx', mimeType: 'application/vnd.ms-excel', base64: 'eA==' },
          { filename: 'rechnung.pdf', mimeType: 'application/pdf', base64: PDF.toString('base64') },
        ],
      })
    );
    expect(out[0]!.filename).toBe('rechnung.pdf');
  });

  it('meldet fehlende Quellen beim Namen', async () => {
    await expect(resolveEmailAttachments([{ source: 'artifact' }], src())).rejects.toThrow(
      /no export in this run/
    );
    await expect(
      resolveEmailAttachments([{ source: 'resource', resourceId: '12' }], src())
    ).rejects.toThrow(/targetAppId/);
    await expect(
      resolveEmailAttachments(
        [{ source: 'resource', resourceId: '${vars.leer}' }],
        src({ loadResource: loadResourceMock })
      )
    ).rejects.toThrow(/not a valid resource id/);
    await expect(
      resolveEmailAttachments([{ source: 'var', sourceKey: 'fehlt' }], src())
    ).rejects.toThrow(/send_email: vars\.fehlt carries no file/);
  });

  it('begrenzt die Gesamtgröße', async () => {
    const big = Buffer.alloc(MAX_EMAIL_ATTACHMENT_BYTES / 2 + 1).toString('base64');
    const env = { base64: big, mimeType: 'application/pdf', filename: 'a.pdf' };
    await expect(
      resolveEmailAttachments(
        [
          { source: 'var', sourceKey: 'a' },
          { source: 'var', sourceKey: 'b' },
        ],
        src({ vars: { a: env, b: env } })
      )
    ).rejects.toThrow(/exceed/);
  });

  it('entfernt Pfad- und Steuerzeichen aus dem Namen, Umlaute bleiben', () => {
    expect(mailFilename('../Prüf\r\nbericht.pdf')).toBe('.._Prüf__bericht.pdf');
    expect(mailFilename('   ')).toBe('anhang');
  });
});

describe('send_email in der Aktion', () => {
  it('hängt den Export dieses Laufs an und legt den Versandnachweis ab', async () => {
    const ctx = actionCtx({ kunde: 'k@example.de' });
    ctx.artifacts.push({
      filename: 'rechnung.pdf',
      mimeType: 'application/pdf',
      base64: pdfEnvelope.base64,
    });
    const step = sendEmailStepSchema.parse({
      type: 'send_email',
      to: '${vars.kunde}',
      subject: 'Ihre Rechnung',
      body: 'Anbei.',
      attachments: [{ source: 'artifact' }],
      resultKey: 'versand',
    });
    const out = await runStep(step, ctx);

    expect(sendEmailMock).toHaveBeenCalledWith(
      expect.objectContaining({
        to: 'k@example.de',
        attachments: [{ filename: 'rechnung.pdf', contentType: 'application/pdf', content: PDF }],
      })
    );
    // `output` is the proof itself, small enough for the run log, and without `value` it ends up under
    // `resultKey` as well.
    expect(out.output).toBe(ctx.vars['versand']);
    expect(ctx.vars['versand']).toMatchObject({
      messageId: '<m1@morfira>',
      to: 'k@example.de',
      attachments: ['rechnung.pdf'],
    });
    expect(Date.parse(String((ctx.vars['versand'] as { sentAt: string }).sentAt))).not.toBeNaN();
  });

  it('lädt eine gespeicherte Datei aus der eigenen App, auf der Lauf-Transaktion', async () => {
    loadResourceMock.mockResolvedValue({
      bytes: PDF,
      mimeType: 'application/pdf',
      filename: 'a.pdf',
    });
    const ctx = actionCtx({ datei: { id: 12 } });
    const step = sendEmailStepSchema.parse({
      type: 'send_email',
      to: 'k@example.de',
      subject: 's',
      body: 'b',
      attachments: [{ source: 'resource', resourceId: '${vars.datei.id}' }],
    });
    await runStep(step, ctx);
    expect(loadResourceMock).toHaveBeenCalledWith(ctx.client, 4, 12);
  });

  it('liest im Probelauf die Anhänge, versendet aber nichts', async () => {
    const ctx = actionCtx({ bericht: pdfEnvelope }, true);
    const step = sendEmailStepSchema.parse({
      type: 'send_email',
      to: 'k@example.de',
      subject: 's',
      body: 'b',
      attachments: [{ source: 'var', sourceKey: 'bericht' }],
    });
    const out = await runStep(step, ctx);
    expect(out.output).toMatchObject({ would: 'send_email', attachments: ['r.pdf'] });
    expect(sendEmailMock).not.toHaveBeenCalled();
  });

  it('lässt eine Mail ohne Anhänge unverändert', async () => {
    const ctx = actionCtx({});
    const step = sendEmailStepSchema.parse({
      type: 'send_email',
      to: 'a@b.c',
      subject: 's',
      body: 'b',
    });
    await runStep(step, ctx);
    expect(sendEmailMock.mock.calls[0]![0]).not.toHaveProperty('attachments');
  });
});

describe('send_email im Workflow', () => {
  it('hängt das gerenderte PDF aus der Variablen an', async () => {
    const ctx = workflowCtx({ pdf: pdfEnvelope });
    const step = workflowSendEmailStepSchema.parse({
      type: 'send_email',
      to: 'k@example.de',
      subject: 's',
      body: 'b',
      attachments: [{ source: 'var', sourceKey: 'pdf' }],
      resultKey: 'versand',
    });
    await getWorkflowStepHandler('send_email')!(step, ctx);
    expect(sendEmailMock.mock.calls[0]![0].attachments).toHaveLength(1);
    expect(ctx.vars['versand']).toMatchObject({ attachments: ['r.pdf'] });
  });

  it('lädt gespeicherte Dateien nur aus der Ziel-App des Schritts', async () => {
    loadResourceMock.mockResolvedValue({
      bytes: PDF,
      mimeType: 'application/pdf',
      filename: 'a.pdf',
    });
    const ohne = workflowSendEmailStepSchema.parse({
      type: 'send_email',
      to: 'k@example.de',
      subject: 's',
      body: 'b',
      attachments: [{ source: 'resource', resourceId: '12' }],
    });
    await expect(getWorkflowStepHandler('send_email')!(ohne, workflowCtx({}))).rejects.toThrow(
      /targetAppId/
    );
    expect(sendEmailMock).not.toHaveBeenCalled();

    await getWorkflowStepHandler('send_email')!({ ...ohne, targetAppId: 7 }, workflowCtx({}));
    expect(loadResourceMock.mock.calls[0]!.slice(1)).toEqual([7, 12]);
  });

  it('kennt keinen Export „dieses Laufs“ — das Schema lehnt ihn ab', () => {
    const r = workflowSendEmailStepSchema.safeParse({
      type: 'send_email',
      to: 'a',
      subject: 's',
      body: 'b',
      attachments: [{ source: 'artifact' }],
    });
    expect(r.success).toBe(false);
  });
});
