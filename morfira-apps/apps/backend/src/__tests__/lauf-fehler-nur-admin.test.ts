import { describe, it, expect, vi, beforeEach } from 'vitest';
import request from 'supertest';
import { readFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';

/**
 * The message of a remote party never reaches a non-admin through the run routes for users
 * (ADR 0440, review M5). A workflow runs as admin and stores the full text; the separation depends
 * on the stored `error_info` (mig. 258), not on text patterns. Tested on a single run, run list
 * with steps, status matrix and user log — and for admins everything is there.
 */

const queryMock = vi.fn();
vi.mock('../db/pool.js', () => ({
  pool: { query: queryMock, on: vi.fn() },
  queryReadOnly: vi.fn(),
  checkDbConnection: vi.fn().mockResolvedValue(true),
}));
vi.mock('../services/workflows/engine.js', () => ({
  startWorkflow: vi.fn(),
  resumeWorkflowRun: vi.fn(),
}));

const { createApp } = await import('../app.js');
const { signToken } = await import('../middleware/auth.js');

const app = createApp();
const token = (isAdmin: boolean) =>
  signToken({
    userId: 1,
    username: isAdmin ? 'admin' : 'anwender',
    displayName: 'X',
    domain: 'morfira',
    roles: [isAdmin ? 'admin' : 'user'],
    isAdmin,
    isSuperAdmin: isAdmin,
  });

const KLARTEXT = 'interne Kundennummer 4711 gesperrt';
// A stored text that **does** contain the message (existing data, a future bug that puts it
// into its sentence): even then a non-admin gets the sentence built from the parts. Since ADR 0440 § 3
// (correction round 2) the engines store neutrally — the whole chain is tested by
// `gegenstelle-kanarie.test.ts`.
const FEHLER = `connector_call jira/vorgang_lesen: HTTP 500: ${KLARTEXT}`;
const INFO = {
  art: 'connector_status',
  teile: { connector: 'jira', operation: 'vorgang_lesen', status: 500 },
  gegenstelle: KLARTEXT,
};

beforeEach(() => {
  queryMock.mockReset().mockImplementation((sql: string, params: unknown[] = []) => {
    if (/application_user_role/.test(sql))
      return Promise.resolve({ rows: [{ total: '1', role: 'editor' }], rowCount: 1 });
    if (/SELECT EXISTS/.test(sql)) return Promise.resolve({ rows: [{ ok: true }], rowCount: 1 });
    if (/FROM app\.application_page_element e/.test(sql))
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
    if (/FROM app\.workflow_run_step/.test(sql))
      return Promise.resolve({
        rows: [
          {
            run_id: 7,
            step_index: 0,
            step_type: 'connector_call',
            node_id: 'n1',
            status: 'error',
            error: FEHLER,
            error_info: INFO,
          },
        ],
        rowCount: 1,
      });
    if (
      /FROM app\.workflow_run r JOIN app\.workflow w ON w\.id = r\.workflow_id\s+WHERE r\.id = \$1/.test(
        sql
      )
    )
      return Promise.resolve({
        rows: [
          {
            id: 7,
            workflow_id: 10,
            workflow_name: 'Abgleich',
            status: 'error',
            error: FEHLER,
            error_info: INFO,
            started_at: new Date(),
            finished_at: new Date(),
            name: 'Abgleich',
            config: { nodes: [] },
          },
        ],
        rowCount: 1,
      });
    if (/SELECT r\.workflow_id FROM app\.workflow_run r/.test(sql))
      return Promise.resolve({ rows: [{ workflow_id: 10 }], rowCount: 1 });
    void params;
    return Promise.resolve({ rows: [], rowCount: 0 });
  });
});

describe('Einzellauf GET /api/apps/:appId/workflow-runs/:runId', () => {
  it('ein Nicht-Admin bekommt Status und Teile, nie den Klartext der Gegenstelle', async () => {
    const res = await request(app)
      .get('/api/apps/3/workflow-runs/7')
      .set('Authorization', `Bearer ${token(false)}`);
    expect(res.status).toBe(200);
    expect(JSON.stringify(res.body)).not.toContain('4711');
    expect(res.body.data.error).toMatch(/HTTP 500/);
    expect(res.body.data.errorInfo).toEqual({ art: INFO.art, teile: INFO.teile });
    expect(res.body.data.steps[0].errorInfo).toEqual({ art: INFO.art, teile: INFO.teile });
  });

  it('ein Admin sieht den Klartext', async () => {
    const res = await request(app)
      .get('/api/apps/3/workflow-runs/7')
      .set('Authorization', `Bearer ${token(true)}`);
    expect(res.body.data.error).toContain(KLARTEXT);
    expect(res.body.data.errorInfo.gegenstelle).toBe(KLARTEXT);
  });
});

describe('Anwender-Protokoll GET …/workflow-runs/:runId/protocol', () => {
  it('ohne Klartext für Nicht-Admins', async () => {
    const res = await request(app)
      .get('/api/apps/3/workflow-runs/7/protocol')
      .set('Authorization', `Bearer ${token(false)}`);
    expect(res.status).toBe(200);
    expect(JSON.stringify(res.body)).not.toContain('4711');
  });
});

describe('Jede Lauf-Route, die einen Fehler liest, liest auch seine Teile', () => {
  it('kein `SELECT … error` auf workflow_run(_step) in routes/apps.ts ohne `error_info`', () => {
    const code = readFileSync(fileURLToPath(new URL('../routes/apps.ts', import.meta.url)), 'utf8');
    const abfragen = [...code.matchAll(/`SELECT[\s\S]*?`/g)].map((m) => m[0]);
    const mitFehler = abfragen.filter(
      (q) => /FROM app\.workflow_run(_step)?\b/.test(q) && /\berror\b(?!_info)/.test(q)
    );
    expect(mitFehler.length).toBeGreaterThanOrEqual(5);
    for (const q of mitFehler) expect(q, q).toMatch(/error_info/);
  });
});
