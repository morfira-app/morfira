import { describe, it, expect, vi, beforeEach } from 'vitest';
import type { PoolClient } from 'pg';
import ExcelJS from 'exceljs';

/**
 * ADR 0173 — the server inserts foreign values into foreign formats: into a JSON text that is then
 * parsed, into the HTML of a mail, into a CSV and an XLSX file. At every place a
 * value stays a value — it sets no field, writes no markup and no formula.
 */

vi.mock('../db/pool.js', () => ({
  pool: {
    query: vi.fn().mockResolvedValue({ rows: [], rowCount: 0 }),
    connect: vi.fn(),
    on: vi.fn(),
  },
  checkDbConnection: vi.fn().mockResolvedValue(true),
}));
vi.mock('../services/actions/engine.js', () => ({ runAction: vi.fn() }));
vi.mock('../services/sse-manager.js', () => ({ sendToUser: vi.fn() }));

const sendEmailMock = vi.fn().mockResolvedValue({ messageId: 'm-1' });
vi.mock('../services/email.js', async (importOriginal) => ({
  ...(await importOriginal<typeof import('../services/email.js')>()),
  sendEmail: sendEmailMock,
}));

const loadCollectionSchemaMock = vi.fn().mockResolvedValue(null);
vi.mock('../services/records/record-store.js', async (importOriginal) => ({
  ...(await importOriginal<typeof import('../services/records/record-store.js')>()),
  loadCollectionSchema: loadCollectionSchemaMock,
}));

await import('../services/actions/steps-io.js');
await import('../services/actions/steps-records.js');
await import('../services/workflows/steps.js');
const { getStepHandler } = await import('../services/actions/registry.js');
const { getWorkflowStepHandler } = await import('../services/workflows/registry.js');
const { buildSystemContextTree } = await import('../services/context.js');
const { toCsv } = await import('../services/csv.js');
const { buildXlsx } = await import('../services/xlsx-export.js');
type StepContext = import('../services/actions/types.js').StepContext;
type WorkflowStepContext = import('../services/workflows/types.js').WorkflowStepContext;

function actionCtx(vars: Record<string, unknown>, dryRun = false): StepContext {
  const context = buildSystemContextTree({ appId: 1, username: 'tester' });
  context.vars = vars;
  return {
    context,
    vars,
    isAdmin: false,
    dryRun,
    signal: new AbortController().signal,
    client: undefined as unknown as PoolClient,
    events: [],
    notifications: [],
    artifacts: [],
    invokeStack: [1],
  };
}

async function upsertData(dataJson: string, vars: Record<string, unknown>) {
  const out = await getStepHandler('upsert_record')!(
    { type: 'upsert_record', collection: 'kontakte', dataJson } as never,
    actionCtx(vars, true)
  );
  return (out.output as { data: Record<string, unknown> }).data;
}

async function zelleTyp(buf: Buffer | string, spalte: number) {
  const wb = new ExcelJS.Workbook();
  const bytes = typeof buf === 'string' ? Buffer.from(buf, 'base64') : buf;
  await wb.xlsx.load(bytes as unknown as ArrayBuffer);
  const cell = wb.worksheets[0]!.getRow(2).getCell(spalte);
  return { type: cell.type, value: cell.value };
}

beforeEach(() => {
  sendEmailMock.mockClear();
});

describe('upsert_record.dataJson: ein Wert setzt keine fremden Felder', () => {
  it('bleibt in seiner Zeichenkette, auch mit Anführungszeichen', async () => {
    const data = await upsertData('{"name": "${vars.name}"}', {
      name: 'x","status":"freigegeben',
    });
    expect(data).toEqual({ name: 'x","status":"freigegeben' });
  });

  it('verfälscht Backslashes nicht mehr (Spike V4)', async () => {
    const data = await upsertData('{"pfad": "${vars.pfad}"}', { pfad: 'C:\\temp' });
    expect(data).toEqual({ pfad: 'C:\\temp' });
  });

  it('löst einen Wert, der selbst wie ein Token aussieht, nicht ein zweites Mal auf', async () => {
    const data = await upsertData('{"notiz": "${vars.notiz}"}', { notiz: '${app.APP_ID}' });
    expect(data).toEqual({ notiz: '${app.APP_ID}' });
  });

  it('setzt an freier Stelle nur einen vollständigen Wert ein', async () => {
    const data = await upsertData('{"menge": ${vars.menge}, "name": "fest"}', {
      menge: '1, "status": "freigegeben"',
    });
    expect(data).toEqual({ menge: '1, "status": "freigegeben"', name: 'fest' });
  });

  it('trägt die dokumentierten Formen weiter: ganzes Objekt und nackte Zahl', async () => {
    expect(await upsertData('${vars.daten}', { daten: '{"name":"Anna","alter":3}' })).toEqual({
      name: 'Anna',
      alter: 3,
    });
    expect(await upsertData('{"menge": ${vars.menge}}', { menge: 5 })).toEqual({ menge: 5 });
  });

  it('nimmt einen Datensatz aus einer Variablen als Ganzes — vorher scheiterte das (ADR 0620)', async () => {
    // The row of an earlier step, not its JSON text.
    expect(await upsertData('${vars.zeile}', { zeile: { name: 'Anna', alter: 3 } })).toEqual({
      name: 'Anna',
      alter: 3,
    });
    // Inside a string it stays text and cannot leave the string.
    expect(await upsertData('{"name": "${vars.zeile}"}', { zeile: { a: 1 } })).toEqual({
      name: '[object Object]',
    });
  });

  it('löst auch dort einen Wert, der wie ein Platzhalter aussieht, nicht ein zweites Mal auf', async () => {
    const data = await upsertData('${vars.zeile}', { zeile: { notiz: '${app.APP_ID}' } });
    expect(data).toEqual({ notiz: '${app.APP_ID}' });
  });
});

describe('send_email mit html: eingesetzte Werte sind Text', () => {
  const html = '<p>Hallo ${vars.name}</p>';
  const fremd = { name: '<a href="https://example.test">Konto bestätigen</a>' };
  const erwartet =
    '<p>Hallo &lt;a href=&quot;https://example.test&quot;&gt;Konto bestätigen&lt;/a&gt;</p>';

  it('im Aktions-Schritt', async () => {
    await getStepHandler('send_email')!(
      { type: 'send_email', to: 'a@example.test', subject: 'S', body: html, html: true } as never,
      actionCtx({ ...fremd })
    );
    expect(sendEmailMock.mock.calls[0]![0].body).toBe(erwartet);
  });

  it('im Workflow-Schritt', async () => {
    const vars: Record<string, unknown> = { ...fremd };
    const context = buildSystemContextTree({ appId: 1, username: 'tester' });
    context.vars = vars;
    await getWorkflowStepHandler('send_email')!(
      { type: 'send_email', to: 'a@example.test', subject: 'S', body: html, html: true } as never,
      { context, vars } as unknown as WorkflowStepContext
    );
    expect(sendEmailMock.mock.calls[0]![0].body).toBe(erwartet);
  });

  it('lässt Text-Mails unverändert', async () => {
    await getStepHandler('send_email')!(
      {
        type: 'send_email',
        to: 'a@example.test',
        subject: 'S',
        body: 'Hallo ${vars.name}',
      } as never,
      actionCtx({ name: 'A & B <x>' })
    );
    expect(sendEmailMock.mock.calls[0]![0].body).toBe('Hallo A & B <x>');
  });
});

describe('CSV-Export des Servers neutralisiert Formeln', () => {
  it('setzt ein Hochkomma vor einen Formel-Anfang, lässt Zahlen stehen', () => {
    const csv = toCsv(
      [{ wer: '=HYPERLINK("https://example.test")', menge: -5, text: '@SUM(1)' }],
      [
        { key: 'wer', header: 'Wer' },
        { key: 'menge', header: 'Menge' },
        { key: 'text', header: 'Text' },
      ]
    );
    expect(csv.split('\r\n')[1]).toBe(`"'=HYPERLINK(""https://example.test"")",-5,'@SUM(1)`);
  });
});

describe('XLSX schreibt nur Primitive', () => {
  it('Export-Knopf: ein Formel-Objekt aus dem Anfragekörper wird Text', async () => {
    const buf = await buildXlsx(
      [
        { key: 'a', header: 'A' },
        { key: 'b', header: 'B' },
      ],
      [
        {
          a: { formula: 'HYPERLINK("https://example.test")' },
          b: { hyperlink: 'https://example.test', text: 'x' },
        },
      ]
    );
    expect((await zelleTyp(buf, 1)).type).toBe(ExcelJS.ValueType.String);
    expect((await zelleTyp(buf, 2)).type).toBe(ExcelJS.ValueType.String);
  });

  it('excel_export-Schritt: ebenso', async () => {
    const ctx = actionCtx({ rows: [{ a: { formula: '1+1' }, b: 5 }] });
    await getStepHandler('excel_export')!(
      { type: 'excel_export', sourceKey: 'rows', filename: 'r.xlsx' } as never,
      ctx
    );
    const a = await zelleTyp(ctx.artifacts[0]!.base64, 1);
    const b = await zelleTyp(ctx.artifacts[0]!.base64, 2);
    expect(a.type).toBe(ExcelJS.ValueType.String);
    expect(b).toEqual({ type: ExcelJS.ValueType.Number, value: 5 });
  });
});
