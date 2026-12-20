import { afterAll, beforeEach, describe, expect, it, vi } from 'vitest';
import request from 'supertest';

/**
 * Guard for ADR 0420: **Every entry point names who answers for it** — or it stands out. One pass
 * per entry type through the real route or engine with a mocked database; what is read off is what
 * arrives at the write points:
 *
 *  - `workflow_run.verantwortlich` (recorded at start),
 *  - the evidence (“Nachweis”) that every action sets before its writes (`set_config('morfira.nachweis')`
 *    — the same value the history trigger reads).
 *
 * Part 2 names the entry points without a signed-in human: event and schedule (the workflow's
 * responsible person, otherwise the operator), webhook (the action's responsible person, otherwise the operator),
 * schedule jobs (operator). MCP is checked by `mcp-route-context.test.ts` through the real route and the SDK.
 * Whoever finds **nobody** writes anyway — and is counted.
 */

const queryMock = vi.fn();
const clientQueryMock = vi.fn();
const connectMock = vi.fn(async () => ({ query: clientQueryMock, release: vi.fn() }));
vi.mock('../db/pool.js', () => ({
  pool: { query: queryMock, connect: connectMock, on: vi.fn() },
  queryReadOnly: vi.fn().mockResolvedValue({ rows: [], rowCount: 0 }),
  checkDbConnection: vi.fn().mockResolvedValue(true),
}));
// The mapping workflow ↔ app is checked by its own tests (ADR 0165); here it is about the evidence.
vi.mock('../services/app-scope.js', async (orig) => ({
  ...(await orig<typeof import('../services/app-scope.js')>()),
  assertWorkflowInApp: vi.fn().mockResolvedValue(undefined),
}));

const { createApp } = await import('../app.js');
const { signToken } = await import('../middleware/auth.js');
const { resumeWorkflowRun } = await import('../services/workflows/engine.js');
const { initWorkflowTriggers, stopWorkflowTriggers } =
  await import('../services/workflows/triggers.js');
const { emitWorkflowEvent } = await import('../services/workflows/event-bus.js');
const { nachweisLuecken, resetNachweisLuecken, runWithCostBearer } =
  await import('../services/ai/cost-bearer.js');
const { alsBetrieb } = await import('../services/betrieb-nachweis.js');
const { logAudit } = await import('../services/audit-service.js');
const { pool } = await import('../db/pool.js');

const APP = 5;
const AKTION = 12;
const WORKFLOW = 3;
const RUFT_AKTION = { steps: [{ type: 'invoke_action', targetAppId: APP, actionId: AKTION }] };
let wartenderLauf: Record<string, unknown> | null = null;
let workflowVerantwortlich: string | null = null;
let aktionVerantwortlich: string | null = null;
let betreiberName: string | null = null;

function antwort(rows: unknown[] = [], rowCount = rows.length) {
  return Promise.resolve({ rows, rowCount });
}

function datenbank(sql: string) {
  if (sql.includes('application_user_role')) {
    return /COUNT\(\*\)/.test(sql)
      ? antwort([{ total: '1', role: 'editor' }])
      : antwort([{ role: 'editor' }]);
  }
  if (sql.includes('webhook_token_hash')) {
    return antwort([{ id: AKTION, app_id: APP, verantwortlich: aktionVerantwortlich }]);
  }
  if (sql.includes('SELECT verantwortlich FROM app.workflow')) {
    return antwort([{ verantwortlich: workflowVerantwortlich }]);
  }
  if (sql.includes('FROM app.instance_setting')) {
    return antwort(betreiberName ? [{ value: betreiberName }] : []);
  }
  if (/SELECT config FROM app\.application_action/.test(sql))
    return antwort([{ config: { steps: [] } }]);
  if (/INSERT INTO app\.application_action_run\b/.test(sql)) return antwort([{ id: 41 }]);
  if (/FROM app\.workflow_run WHERE id = \$1/.test(sql))
    return antwort(wartenderLauf ? [wartenderLauf] : []);
  if (/SELECT config FROM app\.workflow\b/.test(sql)) return antwort([{ config: RUFT_AKTION }]);
  if (/INSERT INTO app\.workflow_run_step/.test(sql)) return antwort([{ id: 201 }]);
  if (/INSERT INTO app\.workflow_run\b/.test(sql)) return antwort([{ id: 31 }]);
  if (/UPDATE app\.workflow_run SET status = 'running'/.test(sql)) return antwort([], 1);
  if (sql.includes('FROM app.workflow_subscription')) {
    return antwort([
      { workflow_id: WORKFLOW, event_pattern: 'action:completed', filter_config: {} },
    ]);
  }
  return antwort([], 0);
}

/** Responsible person and trigger that `startWorkflow` recorded on the run. */
function lauf(): Array<{ verantwortlich: unknown; ausgeloestDurch: unknown }> {
  return queryMock.mock.calls
    .filter(([sql]) => typeof sql === 'string' && /INSERT INTO app\.workflow_run\b/.test(sql))
    .map(([, p]) => ({
      // $7 verantwortlich, $8 ausgeloest_durch ($9 the triggering action, ADR 0448).
      verantwortlich: (p as unknown[])[6],
      ausgeloestDurch: (p as unknown[])[7],
    }));
}

/** Was im Audit ankam: [username, …, verantwortlich, ausfuehrend]. */
function audits(): unknown[][] {
  return queryMock.mock.calls
    .filter(([sql]) => typeof sql === 'string' && sql.includes('INSERT INTO app.audit_log'))
    .map(([, p]) => p as unknown[]);
}

/** The evidence that every action sets before its writes. */
function aktionsNachweis(): Array<{ verantwortlich: string | null; ausfuehrend: string | null }> {
  return clientQueryMock.mock.calls
    .filter(([sql]) => typeof sql === 'string' && sql.includes("'morfira.nachweis'"))
    .map(([, p]) => JSON.parse((p as unknown[])[0] as string));
}

beforeEach(() => {
  wartenderLauf = null;
  workflowVerantwortlich = null;
  aktionVerantwortlich = null;
  betreiberName = null;
  queryMock.mockReset().mockImplementation(datenbank);
  clientQueryMock.mockReset().mockResolvedValue({ rows: [], rowCount: 0 });
  resetNachweisLuecken();
});

afterAll(() => stopWorkflowTriggers());

const app = createApp();
const token = (username: string) =>
  signToken({
    userId: 1,
    username,
    displayName: username,
    domain: 'morfira',
    roles: ['user'],
    isAdmin: false,
    isSuperAdmin: false,
  });

async function bis(bedingung: () => boolean): Promise<void> {
  for (let i = 0; i < 100 && !bedingung(); i++) await new Promise((r) => setTimeout(r, 10));
}

describe('Einstiege nennen, wer einsteht (ADR 0420)', () => {
  it('angemeldete Route: der Mensch — am Lauf festgehalten, in die Aktion des Laufs geerbt', async () => {
    const res = await request(app)
      .post(`/api/apps/${APP}/workflows/${WORKFLOW}/run`)
      .set('Authorization', `Bearer ${token('alice')}`)
      .send({});
    expect(res.status).toBe(200);
    expect(lauf()).toEqual([{ verantwortlich: 'alice', ausgeloestDurch: null }]);
    expect(aktionsNachweis()).toEqual([{ verantwortlich: 'alice', ausfuehrend: 'workflow' }]);
    expect(nachweisLuecken()).toBe(0);
  });

  it('Fortsetzen: Es steht weiter ein, wer den Lauf verantwortet — nicht, wer freigibt', async () => {
    const pos = { x: 0, y: 0 };
    queryMock.mockImplementation((sql: string) =>
      /SELECT config FROM app\.workflow\b/.test(sql)
        ? antwort([
            {
              config: {
                nodes: [
                  { id: 'start', type: 'start', position: pos },
                  { id: 'n0', type: 'approval', message: 'Freigeben?', position: pos },
                  {
                    id: 'n1',
                    type: 'invoke_action',
                    targetAppId: APP,
                    actionId: AKTION,
                    position: pos,
                  },
                ],
                edges: [
                  { id: 'e0', source: 'start', target: 'n0', sourceHandle: 'out' },
                  { id: 'e1', source: 'n0', target: 'n1', sourceHandle: 'approved' },
                ],
              },
            },
          ])
        : datenbank(sql)
    );
    wartenderLauf = {
      workflow_id: WORKFLOW,
      status: 'waiting',
      started_by: 'alice',
      verantwortlich: 'alice',
      resume_state: {
        stack: [],
        visited: ['start', 'n0'],
        index: 1,
        pausedNodeId: 'n0',
        pausedNodeType: 'approval',
        vars: {},
      },
    };
    const chefin = { bearer: 'chefin', verantwortlich: 'chefin', ausfuehrend: 'mensch' } as const;
    const r = await runWithCostBearer(chefin, () => resumeWorkflowRun(31, 'approved', 'chefin'));
    expect(r.status).toBe('success');
    expect(aktionsNachweis()).toEqual([{ verantwortlich: 'alice', ausfuehrend: 'workflow' }]);
  });

  it('Ereignis: verantwortet vom Verantwortlichen des Workflows, der Auslöser steht daneben (E8)', async () => {
    workflowVerantwortlich = 'mahnwesen';
    initWorkflowTriggers();
    const alice = { bearer: 'alice', verantwortlich: 'alice', ausfuehrend: 'mensch' } as const;
    runWithCostBearer(alice, () =>
      emitWorkflowEvent('action:completed', { appId: APP, actionId: 99, status: 'success' })
    );
    await bis(() => aktionsNachweis().length > 0);
    expect(lauf()).toEqual([{ verantwortlich: 'mahnwesen', ausgeloestDurch: 'alice' }]);
    expect(aktionsNachweis()).toEqual([{ verantwortlich: 'mahnwesen', ausfuehrend: 'workflow' }]);
    expect(nachweisLuecken()).toBe(0);
  });

  it('Ereignis ohne Verantwortlichen am Workflow: der Betreiber — und ohne ihn eine gezählte Lücke', async () => {
    betreiberName = 'betrieb';
    emitWorkflowEvent('action:completed', { appId: APP, actionId: 98, status: 'success' });
    await bis(() => aktionsNachweis().length > 0);
    expect(lauf()[0]!.verantwortlich).toBe('betrieb');

    clientQueryMock.mockClear();
    queryMock.mockClear();
    betreiberName = null;
    emitWorkflowEvent('action:completed', { appId: APP, actionId: 97, status: 'success' });
    await bis(() => aktionsNachweis().length > 0);
    expect(lauf()[0]!.verantwortlich).toBeNull();
    expect(nachweisLuecken()).toBeGreaterThan(0);
  });

  it('Webhook: verantwortet von der Aktion, sonst vom Betreiber', async () => {
    aktionVerantwortlich = 'kasse';
    let res = await request(app).post('/api/hooks/geheim').send({ betrag: 3 });
    expect(res.status).toBe(200);
    // The first evidence is that of the webhook action; after it an event workflow can follow, which
    // the subscriptions of the previous cases trigger.
    expect(aktionsNachweis()[0]).toEqual({ verantwortlich: 'kasse', ausfuehrend: 'system' });

    clientQueryMock.mockClear();
    aktionVerantwortlich = null;
    betreiberName = 'betrieb';
    res = await request(app).post('/api/hooks/geheim').send({ betrag: 4 });
    expect(res.status).toBe(200);
    expect(aktionsNachweis()[0]).toEqual({ verantwortlich: 'betrieb', ausfuehrend: 'system' });
  });

  it('Zeitplan-Job: im Namen des Betriebs, der Betreiber steht ein', async () => {
    betreiberName = 'betrieb';
    await alsBetrieb('backup', () =>
      logAudit(pool, { username: 'system:backup', action: 'create', objectType: 'backup' })
    );
    expect(audits()[0]!.slice(-2)).toEqual(['betrieb', 'system']);
    expect(nachweisLuecken()).toBe(0);
  });
});
