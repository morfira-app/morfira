import { describe, it, expect, vi, beforeEach } from 'vitest';
import request from 'supertest';

/**
 * Tasks with a contract (ADR 0415) through the real routes,
 * from the point of view of an ordinary editor: the page gets only the fields of the contract, the
 * return value is checked against it, files go only through this run's run storage, and the data
 * source `workflow-task` delivers the same view.
 */

const queryMock = vi.fn();
vi.mock('../db/pool.js', () => ({
  pool: { query: queryMock, on: vi.fn() },
  queryReadOnly: vi.fn(),
  checkDbConnection: vi.fn().mockResolvedValue(true),
}));

const resumeMock = vi.fn();
vi.mock('../services/workflows/engine.js', () => ({
  startWorkflow: vi.fn(),
  resumeWorkflowRun: resumeMock,
}));

const { createApp } = await import('../app.js');
const { signToken } = await import('../middleware/auth.js');
const { runDataSourceQuery } = await import('../services/data-source.js');

const app = createApp();
const token = signToken({
  userId: 1,
  username: 'meister',
  displayName: 'Meister',
  domain: 'morfira',
  roles: ['buero'],
  isAdmin: false,
  isSuperAdmin: false,
});

const knoten = {
  id: 'n1',
  type: 'user_interaction',
  outputKey: 'pruefung',
  assignTo: { kind: 'group', value: 'buero' },
  fields: [
    { key: 'kunde', mode: 'show', from: 'angebot.kunde' },
    { key: 'pdf', mode: 'show', type: 'file', from: 'angebotPdf' },
    { key: 'rabatt', mode: 'fill', type: 'number', required: true, max: 15 },
    { key: 'beleg', mode: 'fill', type: 'file' },
  ],
};
const laufVars = {
  angebot: { kunde: 'Meier', geheim: 'nicht für die Seite' },
  angebotPdf: { fileRef: 'f-pdf', filename: 'angebot.pdf', mimeType: 'application/pdf', size: 3 },
  intern: 'darf nie ausgeliefert werden',
};
const eigeneDateien = new Set(['f-pdf', 'f-up']);

function db(
  opts: { workflowId?: number; node?: Record<string, unknown>; waitingMessage?: string } = {}
) {
  queryMock.mockImplementation((sql: string, params: unknown[] = []) => {
    if (/application_user_role/.test(sql)) {
      return Promise.resolve({ rows: [{ total: '1', role: 'editor' }], rowCount: 1 });
    }
    if (/SELECT EXISTS/.test(sql)) {
      return Promise.resolve({ rows: [{ ok: Number(params[2]) === 10 }], rowCount: 1 });
    }
    if (/FROM app\.application_page_element e/.test(sql)) {
      return Promise.resolve({
        rows: [
          {
            id: 100,
            page_id: 1,
            element_type: 'workflow-trigger',
            ref_name: null,
            config: { workflowId: 10 },
            data_source: null,
            sort_order: 0,
            slug: 'start',
            meta: {},
          },
        ],
        rowCount: 1,
      });
    }
    if (/FROM app\.workflow_run r JOIN app\.workflow w/.test(sql)) {
      return Promise.resolve({
        rows: [
          {
            status: 'waiting',
            workflow_id: opts.workflowId ?? 10,
            workflow_name: 'Angebotsfreigabe',
            started_by: 'buero',
            resume_state: {
              pausedNodeId: 'n1',
              pausedNodeType: 'user_interaction',
              vars: laufVars,
            },
            config: { nodes: [opts.node ?? knoten] },
            waiting_message: opts.waitingMessage ?? null,
          },
        ],
        rowCount: 1,
      });
    }
    if (/SELECT id::text AS id FROM app\.workflow_run_file/.test(sql)) {
      const ids = (params[1] as string[]).filter((i) => eigeneDateien.has(i));
      return Promise.resolve({ rows: ids.map((id) => ({ id })), rowCount: ids.length });
    }
    if (/SELECT filename, mime_type, bytes FROM app\.workflow_run_file/.test(sql)) {
      return Promise.resolve({
        rows: eigeneDateien.has(String(params[1]))
          ? [{ filename: 'angebot.pdf', mime_type: 'application/pdf', bytes: Buffer.from('PDF') }]
          : [],
        rowCount: 1,
      });
    }
    if (/INSERT INTO app\.workflow_run_file/.test(sql)) {
      return Promise.resolve({ rows: [{ id: 'f-up' }], rowCount: 1 });
    }
    return Promise.resolve({ rows: [], rowCount: 0 });
  });
}

const als = (req: request.Test) => req.set('Authorization', `Bearer ${token}`);

beforeEach(() => {
  queryMock.mockReset();
  resumeMock.mockReset().mockResolvedValue({ runId: 7, status: 'success', vars: {} });
});

describe('GET …/task — nur die Felder des Vertrags', () => {
  it('zeigt die Meldung, wie der Schritt sie aufgelöst hat — nicht den rohen Knotentext', async () => {
    db({
      node: { ...knoten, message: 'Angebot ${vars.nr} prüfen' },
      waitingMessage: 'Angebot A-17 prüfen',
    });
    const res = await als(request(app).get('/api/apps/3/workflow-runs/7/task'));
    expect(res.body.data.message).toBe('Angebot A-17 prüfen');
    const sql = String(
      queryMock.mock.calls.find(([q]) => /workflow_run r JOIN/.test(String(q)))![0]
    );
    expect(sql).toContain("status = 'waiting'");
  });

  it('liefert Felder mit Werten, aber keine übrigen Variablen', async () => {
    db();
    const res = await als(request(app).get('/api/apps/3/workflow-runs/7/task'));
    expect(res.status).toBe(200);
    expect(res.body.data.canAct).toBe(true);
    expect(res.body.data.contract).toBe(true);
    const werte = Object.fromEntries(
      (res.body.data.fields as Array<{ key: string; value: unknown }>).map((f) => [f.key, f.value])
    );
    expect(werte).toEqual({
      kunde: 'Meier',
      pdf: laufVars.angebotPdf,
      rabatt: null,
      beleg: null,
    });
    expect(JSON.stringify(res.body)).not.toContain('nicht für die Seite');
    expect(JSON.stringify(res.body)).not.toContain('darf nie ausgeliefert werden');
  });

  it('ein Lauf eines fremden Workflows ist nicht erreichbar', async () => {
    db({ workflowId: 99 });
    const res = await als(request(app).get('/api/apps/3/workflow-runs/7/task'));
    expect(res.status).toBe(404);
  });
});

describe('Fortsetzen gegen den Vertrag', () => {
  const fortsetzen = (values: Record<string, unknown>) =>
    als(
      request(app)
        .post('/api/apps/3/workflow-runs/7/resume')
        .send({ decision: 'released', output: { values } })
    );

  it('Zurückgeben verlangt die Pflichtfelder nicht, Freigeben schon (Demo-Befund EA4)', async () => {
    db();
    const zurueck = await als(
      request(app)
        .post('/api/apps/3/workflow-runs/7/resume')
        .send({ decision: 'rejected', output: { values: {} }, comment: 'Rabatt nicht abgestimmt' })
    );
    expect(zurueck.status).toBe(200);
    expect(resumeMock).toHaveBeenCalledWith(
      7,
      'rejected',
      'meister',
      expect.anything(),
      expect.anything()
    );

    resumeMock.mockClear();
    const frei = await fortsetzen({});
    expect(frei.status).toBe(400);
    expect(frei.body.code).toBe('INTERACTION_INVALID');
    expect(resumeMock).not.toHaveBeenCalled();
  });

  it('schreibt nur edit/fill als Objekt — show-Felder und Fremdes fallen weg', async () => {
    db();
    const res = await fortsetzen({
      kunde: 'Fremd',
      rabatt: '10',
      beleg: { fileRef: 'f-up', filename: 'b.pdf', mimeType: 'application/pdf', size: 3 },
      intern: 'x',
    });
    expect(res.status).toBe(200);
    expect(resumeMock).toHaveBeenCalledWith(
      7,
      'released',
      'meister',
      {
        rabatt: 10,
        beleg: { fileRef: 'f-up', filename: 'b.pdf', mimeType: 'application/pdf', size: 3 },
      },
      undefined
    );
  });

  it('weist Pflicht und Grenzen ab', async () => {
    db();
    const res = await fortsetzen({ rabatt: 40 });
    expect(res.status).toBe(400);
    expect(res.body.details.issues).toEqual([{ code: 'field', key: 'rabatt', error: 'max' }]);
    expect(resumeMock).not.toHaveBeenCalled();
  });

  it('nimmt keinen Verweis auf eine Datei eines anderen Laufs an', async () => {
    db();
    const res = await fortsetzen({
      rabatt: 1,
      beleg: { fileRef: 'f-fremd', filename: 'x', mimeType: 'application/pdf', size: 1 },
    });
    expect(res.status).toBe(400);
    expect(res.body.details.issues).toEqual([{ code: 'field', key: 'beleg', error: 'file' }]);
  });

  it('ohne Zuweisung zur Gruppe kein Fortsetzen', async () => {
    db({ node: { ...knoten, assignTo: { kind: 'group', value: 'lager' } } });
    const res = await fortsetzen({ rabatt: 1 });
    expect(res.status).toBe(403);
  });
});

describe('Dateien der Aufgabe', () => {
  it('lädt in die Lauf-Ablage — nur für ein Dateifeld zum Ausfüllen', async () => {
    db();
    const ok = await als(
      request(app)
        .post('/api/apps/3/workflow-runs/7/task/files?field=beleg&filename=beleg.pdf')
        .set('Content-Type', 'application/pdf')
        .send(Buffer.from('%PDF-1.4'))
    );
    expect(ok.status).toBe(201);
    expect(ok.body.data).toMatchObject({ fileRef: 'f-up', filename: 'beleg.pdf' });

    const show = await als(
      request(app)
        .post('/api/apps/3/workflow-runs/7/task/files?field=pdf&filename=x.pdf')
        .set('Content-Type', 'application/pdf')
        .send(Buffer.from('%PDF-1.4'))
    );
    expect(show.status).toBe(400);
  });

  it('gibt nur Dateien heraus, die die Aufgabe zeigt — als Anhang', async () => {
    db();
    const ok = await als(request(app).get('/api/apps/3/workflow-runs/7/task/files/f-pdf'));
    expect(ok.status).toBe(200);
    expect(ok.headers['content-disposition']).toContain('attachment');
    expect(ok.headers['content-type']).toContain('application/octet-stream');

    const fremd = await als(request(app).get('/api/apps/3/workflow-runs/7/task/files/f-up'));
    expect(fremd.status).toBe(404);
  });
});

describe('Datenquelle workflow-task', () => {
  const kontext = (params: Record<string, string>) =>
    ({
      sys: {},
      user: { USERNAME: 'meister', ROLES: ['buero'], IS_ADMIN: false },
      app: { APP_ID: 3 },
      page: { elements: {} },
      params,
      flow: {},
    }) as never;

  it('liefert eine Zeile mit den Feldern des Vertrags', async () => {
    db();
    const res = await runDataSourceQuery({ type: 'workflow-task' }, kontext({ runId: '7' }), false);
    expect(res.rows).toEqual([
      {
        kunde: 'Meier',
        pdf: {
          filename: 'angebot.pdf',
          mimeType: 'application/pdf',
          size: 3,
          url: '/api/apps/3/workflow-runs/7/task/files/f-pdf',
        },
        rabatt: null,
        beleg: null,
      },
    ]);
  });

  it('ohne Lauf-Parameter keine Zeile', async () => {
    db();
    const res = await runDataSourceQuery({ type: 'workflow-task' }, kontext({}), false);
    expect(res.rows).toEqual([]);
  });
});
