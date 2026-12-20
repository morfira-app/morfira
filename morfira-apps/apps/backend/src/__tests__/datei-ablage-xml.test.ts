import { describe, it, expect, vi, beforeEach } from 'vitest';
import request from 'supertest';
import { workflowSaveResourceStepSchema } from '@morfira/zod-schemas';

/**
 * ADR 0312/0313 — Dateien rein, Dateien raus:
 *  - An e-invoice arrives as XML. Upload and inbox accept it, also as
 *    `application/octet-stream` with an unambiguous extension.
 *  - XML is **never delivered in the window**: it comes from a foreign sender, and a browser
 *    interprets XML (XHTML namespace, `<?xml-stylesheet?>`).
 *  - `save_resource` exists in the workflow too, with the same storage as in the action — and with
 *    the same limit: whatever is not an allowed file (`text/html` from a foreign response) is
 *    not stored under an address of this application.
 */

const { queryMock, provider, flagMock } = vi.hoisted(() => ({
  queryMock: vi.fn(),
  provider: {
    put: vi.fn(),
    get: vi.fn(),
    delete: vi.fn(),
    deleteApp: vi.fn(),
  },
  flagMock: vi.fn(),
}));

vi.mock('../db/pool.js', () => ({
  pool: { query: queryMock, connect: vi.fn(), on: vi.fn() },
  queryReadOnly: vi.fn(),
  checkDbConnection: vi.fn().mockResolvedValue(true),
}));
vi.mock('../services/storage/registry.js', () => ({
  getActiveStorageProvider: () => provider,
  registerStorageProvider: vi.fn(),
}));
vi.mock('../services/feature-flags.js', async (importOriginal) => {
  const mod = await importOriginal<typeof import('../services/feature-flags.js')>();
  return { ...mod, assertFeatureEnabled: flagMock };
});

const storage = await import('../services/resource-storage.js');
const { createApp } = await import('../app.js');
const { signToken } = await import('../middleware/auth.js');
await import('../services/workflows/engine.js'); // registers the workflow steps
const { getWorkflowStepHandler } = await import('../services/workflows/registry.js');
const { buildSystemContextTree } = await import('../services/context.js');
type WorkflowStepContext = import('../services/workflows/types.js').WorkflowStepContext;

const XML = Buffer.from('<?xml version="1.0"?><rsm:CrossIndustryInvoice/>');

beforeEach(() => {
  queryMock.mockReset();
  for (const fn of Object.values(provider)) fn.mockReset();
  provider.put.mockResolvedValue(undefined);
  provider.delete.mockResolvedValue(undefined);
  flagMock.mockReset();
  flagMock.mockResolvedValue(undefined);
});

describe('attachmentMimeFor', () => {
  it('nimmt XML unter beiden üblichen Typen an und streift Parameter ab', () => {
    expect(storage.attachmentMimeFor('application/xml', 'r.xml')).toBe('application/xml');
    expect(storage.attachmentMimeFor('text/xml; charset=utf-8', 'r.xml')).toBe('text/xml');
  });

  it('nimmt bei application/octet-stream oder fehlendem Typ die Endung', () => {
    expect(storage.attachmentMimeFor('application/octet-stream', 'XRechnung.XML')).toBe(
      'application/xml'
    );
    expect(storage.attachmentMimeFor('', 'scan.JPEG')).toBe('image/jpeg');
    expect(storage.attachmentMimeFor('application/octet-stream', 'tool.exe')).toBeUndefined();
  });

  it('deutet einen ausdrücklich fremden Typ nie über die Endung um', () => {
    expect(storage.attachmentMimeFor('text/html', 'rechnung.pdf')).toBeUndefined();
  });
});

describe('isStorableMime / servesInline', () => {
  it('legt nur ab, was ein Upload oder Export auch liefern darf', () => {
    for (const mime of [
      'application/pdf',
      'application/xml',
      'text/xml',
      'image/png',
      'text/csv',
    ]) {
      expect(storage.isStorableMime(mime), mime).toBe(true);
    }
    for (const mime of ['text/html', 'application/javascript', 'application/octet-stream', '']) {
      expect(storage.isStorableMime(mime), mime).toBe(false);
    }
  });

  it('zeigt Bilder, PDF und Text im Fenster, alles andere nicht', () => {
    expect(storage.servesInline('image/png')).toBe(true);
    expect(storage.servesInline('application/pdf')).toBe(true);
    expect(storage.servesInline('text/plain')).toBe(true);
    expect(storage.servesInline('application/xml')).toBe(false);
    expect(storage.servesInline('text/xml')).toBe(false);
  });
});

describe('storeGeneratedResource', () => {
  const db = { query: queryMock } as unknown as import('pg').Pool;
  const input = {
    appId: 3,
    filename: 'rechnung.xml',
    mimeType: 'application/xml',
    bytes: XML,
    createdBy: 'system:workflow',
  };

  it('schreibt Bytes und Zeile und liefert die unerratbare Adresse', async () => {
    queryMock.mockResolvedValue({ rows: [{ id: 41 }] });
    const out = await storage.storeGeneratedResource(db, input);
    expect(out.id).toBe(41);
    expect(out.url).toMatch(/^\/api\/resources\/3\/by-name\/[0-9a-f-]{36}\.xml$/);
    expect(provider.put).toHaveBeenCalledTimes(1);
  });

  it('räumt die Bytes wieder weg, wenn die Zeile scheitert', async () => {
    queryMock.mockRejectedValue(new Error('db down'));
    await expect(storage.storeGeneratedResource(db, input)).rejects.toThrow('db down');
    const stored = provider.put.mock.calls[0]![1] as string;
    expect(provider.delete).toHaveBeenCalledWith(3, stored);
  });

  it('lehnt fremde Typen, leere und zu große Dateien ab, bevor etwas geschrieben wird', async () => {
    await expect(
      storage.storeGeneratedResource(db, { ...input, mimeType: 'text/html' })
    ).rejects.toThrow(/cannot be stored/);
    await expect(
      storage.storeGeneratedResource(db, { ...input, bytes: Buffer.alloc(0) })
    ).rejects.toThrow(/empty/);
    await expect(
      storage.storeGeneratedResource(db, {
        ...input,
        bytes: Buffer.alloc(storage.MAX_RESOURCE_BYTES + 1),
      })
    ).rejects.toThrow(/exceed/);
    expect(provider.put).not.toHaveBeenCalled();
  });
});

describe('Auslieferung (ADR 0312)', () => {
  const STORED = '7f1c0e5a-2b3d-4c5e-8a9b-0d1e2f3a4b5c.xml';

  it('liefert XML als Download mit bereinigtem Namen, nie zum Anzeigen', async () => {
    queryMock.mockResolvedValue({
      rows: [
        { stored_name: STORED, mime_type: 'application/xml', filename: 'Rechnung "4711".xml' },
      ],
    });
    provider.get.mockResolvedValue(XML);
    const res = await request(createApp()).get(`/api/resources/1/by-name/${STORED}`);
    expect(res.status).toBe(200);
    expect(res.headers['content-disposition']).toBe('attachment; filename="Rechnung _4711_.xml"');
    expect(res.headers['x-content-type-options']).toBe('nosniff');
  });

  it('zeigt ein PDF weiterhin im Fenster', async () => {
    queryMock.mockResolvedValue({
      rows: [{ stored_name: 'a.pdf', mime_type: 'application/pdf', filename: 'r.pdf' }],
    });
    provider.get.mockResolvedValue(Buffer.from('%PDF'));
    const res = await request(createApp()).get('/api/resources/1/by-name/a.pdf');
    expect(res.status).toBe(200);
    // In the window (`inline`), not as a download — with a name, since the UI loads files with a token
    // and otherwise saved them under the storage name (ADR 0320).
    expect(res.headers['content-disposition']).toMatch(/^inline; filename="/);
  });
});

describe('Upload einer XRechnung (ADR 0312)', () => {
  const token = signToken({
    userId: 1,
    username: 'admin',
    displayName: 'Admin',
    domain: 'morfira',
    roles: ['admin'],
    isAdmin: true,
    isSuperAdmin: false,
  });

  it('nimmt eine .xml an, die der Browser ohne Typ schickt', async () => {
    queryMock.mockResolvedValue({ rows: [{ id: 9 }] });
    const res = await request(createApp())
      .post('/api/apps/1/resources?filename=XRechnung-4711.xml')
      .set('Authorization', `Bearer ${token}`)
      .set('Content-Type', 'application/octet-stream')
      .send(XML);
    expect(res.status).toBe(201);
    const insert = queryMock.mock.calls.find((c) =>
      String(c[0]).includes('INSERT INTO app.application_resource')
    );
    expect(insert![1]).toContain('application/xml');
  });

  it('weist eine unbekannte Datei weiter ab', async () => {
    const res = await request(createApp())
      .post('/api/apps/1/resources?filename=tool.exe')
      .set('Authorization', `Bearer ${token}`)
      .set('Content-Type', 'application/octet-stream')
      .send(Buffer.from('MZ'));
    expect(res.status).toBe(400);
    expect(res.body.error?.code ?? res.body.code).toBe('BAD_MIME');
  });
});

describe('save_resource im Workflow (ADR 0313)', () => {
  function makeCtx(vars: Record<string, unknown>): WorkflowStepContext {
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
  const handler = () => getWorkflowStepHandler('save_resource')!;

  it('legt die Datei-Hülle eines vorigen Schritts in der Ziel-App ab', async () => {
    queryMock.mockResolvedValue({ rows: [{ id: 77 }] });
    const ctx = makeCtx({
      bericht: { base64: XML.toString('base64'), mimeType: 'application/xml', filename: 'x.xml' },
      nr: '4711',
    });
    const step = workflowSaveResourceStepSchema.parse({
      type: 'save_resource',
      targetAppId: 5,
      sourceKey: 'bericht',
      filename: 'rechnung-${vars.nr}.xml',
      resultKey: 'datei',
    });
    const out = await handler()(step, ctx);

    expect(ctx.vars['datei']).toMatchObject({ id: 77, filename: 'rechnung-4711.xml' });
    expect(out.output).toMatchObject({ id: 77 });
    const insert = queryMock.mock.calls[0] as unknown as [string, unknown[]];
    expect(insert[1].slice(0, 2)).toEqual([5, 'rechnung-4711.xml']);
    expect(insert[1][3]).toBe('application/xml');
    expect(insert[1][5]).toBe('system:workflow');
  });

  it('legt keine fremde Antwort als Datei ab', async () => {
    const ctx = makeCtx({
      antwort: { base64: Buffer.from('<script>').toString('base64'), mimeType: 'text/html' },
    });
    const step = workflowSaveResourceStepSchema.parse({
      type: 'save_resource',
      targetAppId: 5,
      sourceKey: 'antwort',
    });
    await expect(handler()(step, ctx)).rejects.toThrow(/cannot be stored/);
    expect(provider.put).not.toHaveBeenCalled();
  });

  it('nennt den Schritt, wenn die Variable keine Datei ist', async () => {
    const step = workflowSaveResourceStepSchema.parse({
      type: 'save_resource',
      targetAppId: 5,
      sourceKey: 'zeilen',
    });
    await expect(handler()(step, makeCtx({ zeilen: [{ a: 1 }] }))).rejects.toThrow(
      /save_resource: vars\.zeilen has no base64/
    );
    await expect(handler()(step, makeCtx({}))).rejects.toThrow(
      /save_resource: vars\.zeilen carries no file/
    );
  });
});
