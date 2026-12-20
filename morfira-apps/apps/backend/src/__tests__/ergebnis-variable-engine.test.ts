import { readdirSync, readFileSync } from 'node:fs';
import { join } from 'node:path';
import { describe, it, expect, vi, beforeEach } from 'vitest';
import type { ContextTree } from '@morfira/types';

import { normalfall } from './helpers/e-invoice-fixtures.js';

/**
 * What a step stores under `resultKey` must be there after the **real run** — not just after
 * calling the handler.
 *
 * The action engine writes a step's `output` to `vars[resultKey]` (`engine.ts`,
 * `graph-executor.ts`). A handler that stores something there itself and returns a short version
 * as `output` gets overwritten. That is how `send_email` lost its proof of dispatch (ADR 0313) and
 * `e_invoice` its verdict, messages and validation report (ADR 0315) — found 2026-10-23 in the run
 * against the validation backend, after all handler tests were green. That is why this test runs through `runAction`.
 *
 * Since 2026-10-24, a handler whose value differs from the log returns both: `output` (the
 * short version in `application_action_run_step`) and `value` (what `resultKey` gets). Storing happens
 * in exactly one place (`applyResultKey`). Seven older steps had had the same bug since August.
 */

const queryMock = vi.fn();
const clientQueryMock = vi.fn();
const connectMock = vi.fn(async () => ({ query: clientQueryMock, release: vi.fn() }));
const { sendEmailMock, loadResourceMock, ocrMock, importMock, upsertMock, solverMock } = vi.hoisted(
  () => ({
    sendEmailMock: vi.fn(),
    loadResourceMock: vi.fn(),
    ocrMock: vi.fn(),
    importMock: vi.fn(),
    upsertMock: vi.fn(),
    solverMock: vi.fn(),
  })
);

vi.mock('../db/pool.js', () => ({
  pool: { query: queryMock, connect: connectMock, on: vi.fn() },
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
vi.mock('../services/ai/document-extract.js', async (importOriginal) => ({
  ...(await importOriginal<typeof import('../services/ai/document-extract.js')>()),
  extractDocumentText: ocrMock,
}));
vi.mock('../services/file-parsers/service.js', async (importOriginal) => ({
  ...(await importOriginal<typeof import('../services/file-parsers/service.js')>()),
  importRecordsOnClient: importMock,
}));
vi.mock('../services/records/record-store.js', async (importOriginal) => ({
  ...(await importOriginal<typeof import('../services/records/record-store.js')>()),
  loadCollectionSchema: vi.fn().mockResolvedValue(null),
  upsertRecordWithHistory: upsertMock,
}));
vi.mock('../services/solver/run.js', async (importOriginal) => ({
  ...(await importOriginal<typeof import('../services/solver/run.js')>()),
  planSolverRun: vi.fn().mockResolvedValue({ needsJob: false, engine: 'greedy' }),
  runStoredSolverModel: solverMock,
}));

const { runAction } = await import('../services/actions/engine.js');

function context(): ContextTree {
  return {
    sys: { LOCALE: 'de', TODAY: '2026-10-23', NOW: '2026-10-23T10:00:00Z', USER: 'admin' },
    user: {
      USERNAME: 'admin',
      DISPLAY_NAME: 'Admin',
      USER_ID: 1,
      DOMAIN: 'morfira',
      ROLES: ['admin'],
      IS_ADMIN: true,
      IS_SUPERADMIN: false,
    },
    app: { APP_ID: 1, APP_NAME: 'Demo' },
    page: { PAGE_ID: 5, PAGE_NAME: '', PAGE_SLUG: '', elements: {} },
    params: {},
    flow: {},
  } as unknown as ContextTree;
}

/** `steps` is action 1; `sub` is action 2, which `try` runs as a subgraph. */
function prime(steps: Array<Record<string, unknown>>, sub: Array<Record<string, unknown>> = []) {
  let id = 100;
  queryMock.mockReset();
  queryMock.mockImplementation(async (text: string, params: unknown[] = []) => {
    if (/SELECT config FROM app\.application_action/.test(text))
      return { rows: [{ config: { steps: params[0] === 2 ? sub : steps } }], rowCount: 1 };
    if (/INSERT INTO app\.application_action_run_step/.test(text))
      return { rows: [{ id: ++id }], rowCount: 1 };
    if (/INSERT INTO app\.application_action_run\b/.test(text))
      return { rows: [{ id: 1 }], rowCount: 1 };
    return { rows: [], rowCount: 1 };
  });
}

const run = () =>
  runAction(1, 1, { context: context(), isAdmin: true, username: 'admin', input: {} });

beforeEach(() => {
  clientQueryMock.mockReset();
  clientQueryMock.mockResolvedValue({ rows: [], rowCount: 0 });
  sendEmailMock.mockReset();
  sendEmailMock.mockResolvedValue({ messageId: '<m1@morfira>' });
});

/** What the run wrote to the log for a step (`application_action_run_step.output`). */
function protokoll(): unknown[] {
  return queryMock.mock.calls
    .filter(([text]) => /UPDATE app\.application_action_run_step/.test(String(text)))
    .map(([, params]) => {
      const out = (params as unknown[])[1];
      return out === null ? null : JSON.parse(String(out));
    });
}

describe('resultKey nach dem echten Lauf', () => {
  it('e_invoice: Urteil, Meldungen und Datei stehen in vars — und die Rechnung ist der Download', async () => {
    prime([
      { type: 'set_variable', key: 'bt', value: JSON.stringify(normalfall) },
      { type: 'e_invoice', sourceKey: 'bt', resultKey: 'erechnung' },
    ]);
    const r = await run();
    expect(r.status, r.error).toBe('success');
    const e = r.vars['erechnung'] as {
      status: string;
      issues: unknown[];
      file: { filename: string };
      totals: { gross: number };
    };
    expect(e.status).toBe('not_checked');
    expect(Array.isArray(e.issues)).toBe(true);
    expect(e.file.filename).toBe('RE-2026-0101.xml');
    expect(e.totals.gross).toBe(2455.33);
    expect(r.artifacts.map((a) => a.filename)).toEqual(['RE-2026-0101.xml']);
  }, 30_000);

  it('send_email: der Versandnachweis trägt Empfänger und Zeitpunkt, nicht nur die Nachrichten-ID', async () => {
    prime([
      {
        type: 'send_email',
        to: 'kunde@example.de',
        subject: 'Rechnung',
        body: 'Anbei.',
        resultKey: 'versand',
      },
    ]);
    const r = await run();
    expect(r.status, r.error).toBe('success');
    expect(r.vars['versand']).toMatchObject({
      messageId: '<m1@morfira>',
      to: 'kunde@example.de',
      sentAt: expect.any(String),
      attachments: [],
    });
  });
});

describe('resultKey nach dem echten Lauf — die sieben älteren Schritte (2026-10-24)', () => {
  it('parse_file: resultKey trägt die Zeilen, das Protokoll nur die Anzahl', async () => {
    prime([
      { type: 'set_variable', key: 'datei', value: 'name,preis\nA,1\nB,2' },
      { type: 'parse_file', format: 'csv', sourceKey: 'datei', resultKey: 'zeilen' },
    ]);
    const r = await run();
    expect(r.status, r.error).toBe('success');
    expect(r.vars['zeilen']).toEqual([
      expect.objectContaining({ name: 'A' }),
      expect.objectContaining({ name: 'B' }),
    ]);
    expect(protokoll()[1]).toEqual({ format: 'csv', rows: 2 });
  });

  it('html_extract: resultKey trägt die Zeilen', async () => {
    prime([
      {
        type: 'set_variable',
        key: 'seite',
        value:
          '<table><tr class="z"><td class="n">A</td></tr><tr class="z"><td class="n">B</td></tr></table>',
      },
      {
        type: 'html_extract',
        sourceKey: 'seite',
        rowSelector: 'tr.z',
        fields: { name: 'td.n' },
        resultKey: 'artikel',
      },
    ]);
    const r = await run();
    expect(r.status, r.error).toBe('success');
    expect(r.vars['artikel']).toEqual([{ name: 'A' }, { name: 'B' }]);
    expect(protokoll()[1]).toEqual({ rows: 2 });
  });

  it('import_file: resultKey trägt die Zahl, wie die Hilfe sagt', async () => {
    importMock.mockResolvedValue({ created: 2, updated: 1 });
    prime([
      { type: 'set_variable', key: 'datei', value: 'name\nA' },
      {
        type: 'import_file',
        format: 'csv',
        sourceKey: 'datei',
        collection: 'kunden',
        resultKey: 'anzahl',
      },
    ]);
    const r = await run();
    expect(r.status, r.error).toBe('success');
    expect(r.vars['anzahl']).toBe(3);
    expect(protokoll()[1]).toEqual({ collection: 'kunden', records: 3 });
  });

  it('load_resource: resultKey trägt die Datei, das Protokoll nur Name und Größe', async () => {
    loadResourceMock.mockResolvedValue({
      bytes: Buffer.from('%PDF-1.7'),
      mimeType: 'application/pdf',
      filename: 'beleg.pdf',
    });
    prime([{ type: 'load_resource', resourceId: '7', resultKey: 'beleg' }]);
    const r = await run();
    expect(r.status, r.error).toBe('success');
    expect(r.vars['beleg']).toEqual({
      base64: Buffer.from('%PDF-1.7').toString('base64'),
      mimeType: 'application/pdf',
      filename: 'beleg.pdf',
    });
    expect(protokoll()[0]).toEqual({
      filename: 'beleg.pdf',
      mimeType: 'application/pdf',
      bytes: 8,
    });
  });

  it('ocr_extract: resultKey trägt den Text', async () => {
    loadResourceMock.mockResolvedValue({
      bytes: Buffer.from('png'),
      mimeType: 'image/png',
      filename: 'scan.png',
    });
    ocrMock.mockResolvedValue('Erkannter Text');
    prime([{ type: 'ocr_extract', resourceId: '7', resultKey: 'text' }]);
    const r = await run();
    expect(r.status, r.error).toBe('success');
    expect(r.vars['text']).toBe('Erkannter Text');
    expect(protokoll()[0]).toEqual({ length: 14, mimeType: 'image/png' });
  });

  it('solve: resultKey trägt { rows, metrics, explanation }', async () => {
    const loesung = {
      rows: [{ wer: 'A', was: 'X' }],
      metrics: { status: 'optimal' },
      explanation: { violated: [] },
    };
    solverMock.mockResolvedValue(loesung);
    prime([{ type: 'solve', model: 'auswahl', values: '{}', resultKey: 'plan' }]);
    const r = await run();
    expect(r.status, r.error).toBe('success');
    expect(r.vars['plan']).toEqual(loesung);
    expect(protokoll()[0]).toEqual({ status: 'optimal', rows: 1 });
  });

  it('upsert_record: resultKey trägt den Schlüssel, das Protokoll das ganze Ergebnis', async () => {
    upsertMock.mockResolvedValue({ recordKey: 'K-7', created: true });
    prime([
      {
        type: 'upsert_record',
        collection: 'kunden',
        data: { name: 'A' },
        resultKey: 'neu',
      },
    ]);
    const r = await run();
    expect(r.status, r.error).toBe('success');
    expect(r.vars['neu']).toBe('K-7');
    expect(protokoll()[0]).toEqual({ recordKey: 'K-7', created: true });
  });

  it('e_invoice: das Protokoll trägt die Kurzfassung, nicht Datei und Prüfbericht', async () => {
    prime([
      { type: 'set_variable', key: 'bt', value: JSON.stringify(normalfall) },
      { type: 'e_invoice', sourceKey: 'bt', resultKey: 'erechnung' },
    ]);
    const r = await run();
    expect(r.status, r.error).toBe('success');
    expect(protokoll()[1]).toEqual({
      status: 'not_checked',
      invoiceNumber: 'RE-2026-0101',
      filename: 'RE-2026-0101.xml',
      issues: expect.any(Number),
    });
  }, 30_000);

  it('im Untergraphen (try) gilt dasselbe — graph-executor legt über applyResultKey ab', async () => {
    prime(
      [{ type: 'try', actionId: 2 }],
      [
        { type: 'set_variable', key: 'datei', value: 'name\nA' },
        { type: 'parse_file', format: 'csv', sourceKey: 'datei', resultKey: 'zeilen' },
      ]
    );
    const r = await run();
    expect(r.status, r.error).toBe('success');
    expect(r.vars['zeilen']).toEqual([expect.objectContaining({ name: 'A' })]);
  });
});

describe('Wächter: kein Aktions-Handler legt sein Ergebnis selbst unter resultKey ab', () => {
  // The way is `return { output, value }` — storing happens solely in `applyResultKey` (registry.ts).
  // If a handler writes to `vars[step.resultKey]` itself and returns a short version, the runner
  // overwrites its value again: exactly the bug that seven steps had since August.
  const dir = join(import.meta.dirname, '../services/actions');
  const dateien = readdirSync(dir).filter((f) => f.endsWith('.ts') && f !== 'registry.ts');

  it.each(dateien)('%s', (datei) => {
    // Without comment lines: the contract may be described there.
    const quelle = readFileSync(join(dir, datei), 'utf8')
      .split('\n')
      .filter((zeile) => !/^\s*(\/\/|\*|\/\*)/.test(zeile))
      .join('\n');
    expect(quelle).not.toMatch(/vars\[\s*(?:step|bodyStep)\.resultKey\s*\]\s*=/);
    expect(quelle).not.toMatch(/vars\[\s*resultKey\s*\]\s*=/);
  });
});
