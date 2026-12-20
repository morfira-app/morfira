import { describe, it, expect, vi, beforeEach } from 'vitest';
import { readFileSync } from 'node:fs';
import { dirname, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';

/**
 * Guard for ADR 0466: **Every run has an identifier, and every AI call in it carries it.**
 *
 * The real engine (workflow and action), the real counting point (`llm-client.ts` → `ai_usage`) and
 * the real driver to the Core (`openai-compatible.ts`) run; only the database and `fetch` are mocked.
 * What is tested is what goes out: the identifier on the run, in the header to the Core and in the
 * usage row — including the run columns and the flag “went to the Core”.
 */

const queryMock = vi.fn();
const clientQueryMock = vi.fn();
const connectMock = vi.fn(async () => ({ query: clientQueryMock, release: vi.fn() }));
vi.mock('../db/pool.js', () => ({
  pool: { query: queryMock, connect: connectMock, on: vi.fn() },
  queryReadOnly: vi.fn().mockResolvedValue({ rows: [], rowCount: 0 }),
  checkDbConnection: vi.fn().mockResolvedValue(true),
}));

const { startWorkflow, resumeWorkflowRun, legeLaufAn, starteAngelegtenLauf } =
  await import('../services/workflows/engine.js');
const { runAction } = await import('../services/actions/engine.js');
const { runWithRequestContext, KENNUNG_FORM } = await import('../services/request-context.js');

// The Core's well-formedness rule (ADR-021) — read, not copied: if the Core changes it,
// Morfira's identifier must still fit into it.
const SRC = dirname(fileURLToPath(import.meta.url));
const MIDDLEWARE_PY = resolve(SRC, '../../../../../morfira-core/backend/app/api/middleware.py');
const CORE_FORM = (() => {
  const m = /_SAFE_REQUEST_ID = re\.compile\(r"([^"]+)"\)/.exec(
    readFileSync(MIDDLEWARE_PY, 'utf8')
  );
  if (!m) throw new Error('Regel des Core nicht gefunden');
  return new RegExp(m[1]!);
})();
const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/;

// ── Connections: the Core and a third-party provider ─────────────────────────────────────────────
const CORE = {
  id: 1,
  app_id: null,
  name: 'Core',
  slug: 'core',
  provider: 'openai-compatible',
  config: { baseUrl: 'http://core/v1', defaultModel: 'm', forwardEndUser: true },
  secret_ref: null,
  is_active: true,
};
const FREMD = {
  ...CORE,
  name: 'Fremd',
  slug: 'fremd',
  config: { baseUrl: 'https://openrouter.ai/api/v1', defaultModel: 'm', fileAction: 'allow' },
};
let verbindung: Omit<typeof CORE, 'config'> & { config: Record<string, unknown> } = CORE;

// ── The mocked database ──────────────────────────────────────────────────────────────────────
const WF_RUN = 31;
const ACTION_RUN = 41;
let workflowKonfig: unknown = { steps: [] };
let aktionsSchritte: unknown[] = [];
let wartenderLauf: Record<string, unknown> | null = null;
let fortsetzenKennung: string | null = 'lauf-k';
let angelegterLauf: Record<string, unknown> | null = null;

const antwort = (rows: unknown[] = [], rowCount = rows.length) =>
  Promise.resolve({ rows, rowCount });

function datenbank(sql: string, params?: unknown[]) {
  if (sql.includes('INSERT INTO app.ai_usage')) return antwort([], 1);
  if (sql.includes('llm_connection')) {
    const slug = params?.[0];
    return antwort(typeof slug === 'string' && slug !== verbindung.slug ? [] : [verbindung]);
  }
  if (/SELECT config FROM app\.application_action/.test(sql)) {
    return antwort([{ config: { steps: aktionsSchritte } }]);
  }
  if (/INSERT INTO app\.application_action_run_step/.test(sql)) return antwort([{ id: 101 }]);
  if (/INSERT INTO app\.application_action_run\b/.test(sql)) return antwort([{ id: ACTION_RUN }]);
  if (/SELECT workflow_id, status, resume_state, started_by/.test(sql)) {
    return antwort(wartenderLauf ? [wartenderLauf] : []);
  }
  if (/SELECT config FROM app\.workflow\b/.test(sql)) return antwort([{ config: workflowKonfig }]);
  if (/INSERT INTO app\.workflow_run_step/.test(sql)) return antwort([{ id: 201 }]);
  if (/INSERT INTO app\.workflow_run_start/.test(sql)) return antwort([], 1);
  if (/INSERT INTO app\.workflow_run\b/.test(sql)) return antwort([{ id: WF_RUN }]);
  if (/UPDATE app\.workflow_run SET status = 'running'/.test(sql)) {
    return antwort([{ prozess: null, request_id: fortsetzenKennung }], 1);
  }
  if (/WITH alt AS/.test(sql)) return antwort(angelegterLauf ? [angelegterLauf] : []);
  // The run from the query trigger belongs to this process (ADR 0445, N2).
  if (/SELECT 1 FROM app\.workflow_run WHERE id = \$1 AND status = 'running'/.test(sql)) {
    return antwort([{ '?column?': 1 }]);
  }
  return antwort([], 0);
}

// ── Was hinausgeht ───────────────────────────────────────────────────────────────────────────────
const fetchMock = vi.fn(async (_url: string, _init?: RequestInit) =>
  Promise.resolve(
    new Response(
      JSON.stringify({
        choices: [{ message: { role: 'assistant', content: 'ok' }, finish_reason: 'stop' }],
        usage: { prompt_tokens: 7, completion_tokens: 5, cost: 0.02, currency: 'EUR' },
      }),
      { status: 200, headers: { 'Content-Type': 'application/json' } }
    )
  )
);

/** The `X-Request-Id` header per call to the model. */
const gesendet = () =>
  fetchMock.mock.calls.map(
    ([, init]) => ((init?.headers ?? {}) as Record<string, string>)['X-Request-Id']
  );

/** The usage rows: identifier, workflow run, action run, to the Core. */
function verbrauch() {
  return queryMock.mock.calls
    .filter(([sql]) => typeof sql === 'string' && sql.includes('INSERT INTO app.ai_usage'))
    .map(([, p]) => {
      const v = p as unknown[];
      return {
        requestId: v[16],
        workflowRunId: v[23],
        actionRunId: v[24],
        anCore: v[25],
      };
    });
}

/** The identifier a run was created with — column `request_id` via its `$n` in VALUES. */
function kennungAmLauf(tabelle: 'workflow_run' | 'application_action_run'): unknown[] {
  return queryMock.mock.calls
    .filter(
      ([sql]) => typeof sql === 'string' && new RegExp(`INSERT INTO app\\.${tabelle}\\b`).test(sql)
    )
    .map(([sql, p]) => {
      const m = /\(([^)]*)\)\s*VALUES\s*\(([^)]*)\)/.exec(sql as string)!;
      const spalten = m[1]!.split(',').map((s) => s.trim());
      const werte = m[2]!.split(',').map((s) => s.trim());
      const platz = /^\$(\d+)$/.exec(werte[spalten.indexOf('request_id')] ?? '');
      return platz ? (p as unknown[])[Number(platz[1]) - 1] : undefined;
    });
}

const KI_SCHRITT = { type: 'ai_completion', prompt: 'p', resultKey: 'r' };

beforeEach(() => {
  verbindung = CORE;
  workflowKonfig = { steps: [KI_SCHRITT] };
  aktionsSchritte = [{ type: 'ai_generate', prompt: 'Fasse zusammen', resultKey: 'text' }];
  wartenderLauf = null;
  fortsetzenKennung = 'lauf-k';
  angelegterLauf = null;
  queryMock.mockReset().mockImplementation(datenbank);
  clientQueryMock.mockReset().mockResolvedValue({ rows: [], rowCount: 0 });
  fetchMock.mockClear();
  vi.stubGlobal('fetch', fetchMock);
});

describe('jeder Lauf hat eine Kennung (ADR 0466)', () => {
  it('ein Zeitplan-Lauf bekommt eine eigene — wohlgeformt, auch nach der Regel des Core', async () => {
    const r = await startWorkflow(3, { startedBy: 'system:cron' });
    expect(r.status).toBe('success');
    const [kennung] = kennungAmLauf('workflow_run');
    expect(kennung).toMatch(UUID);
    expect(kennung).toMatch(CORE_FORM);
    expect(kennung).toMatch(KENNUNG_FORM);
    // Morfira checks with the same rule as the Core.
    expect(KENNUNG_FORM.source).toBe(CORE_FORM.source);
  });

  it('der KI-Aufruf im Lauf trägt sie — an den Core und in der Verbrauchszeile', async () => {
    await startWorkflow(3, { startedBy: 'system:cron' });
    const [kennung] = kennungAmLauf('workflow_run');
    expect(gesendet()).toEqual([kennung]);
    expect(verbrauch()).toEqual([
      { requestId: kennung, workflowRunId: WF_RUN, actionRunId: null, anCore: true },
    ]);
  });

  it('zwei Zeitplan-Läufe haben zwei Kennungen', async () => {
    await startWorkflow(3, { startedBy: 'system:cron' });
    await startWorkflow(3, { startedBy: 'system:cron' });
    const [a, b] = kennungAmLauf('workflow_run');
    expect(a).not.toBe(b);
    expect(gesendet()).toEqual([a, b]);
  });

  it('ein Lauf aus einer Anfrage behält die Kennung der Anfrage', async () => {
    await runWithRequestContext({ requestId: 'http-abc' }, () =>
      startWorkflow(3, { startedBy: 'admin' })
    );
    expect(kennungAmLauf('workflow_run')).toEqual(['http-abc']);
    expect(gesendet()).toEqual(['http-abc']);
    expect(verbrauch()[0]).toMatchObject({ requestId: 'http-abc', workflowRunId: WF_RUN });
  });

  it('ein fremder Anbieter bekommt die Kennung nicht, die Zeile trägt sie trotzdem — ohne „an den Core“', async () => {
    verbindung = FREMD;
    await startWorkflow(3, { startedBy: 'system:cron' });
    const [kennung] = kennungAmLauf('workflow_run');
    expect(gesendet()).toEqual([undefined]);
    expect(verbrauch()).toEqual([
      { requestId: kennung, workflowRunId: WF_RUN, actionRunId: null, anCore: false },
    ]);
  });

  it('nach der Wartepause tragen die Schritte die Kennung des Laufs, nicht die der Entscheidung', async () => {
    const pos = { x: 0, y: 0 };
    workflowKonfig = {
      nodes: [
        { id: 'start', type: 'start', position: pos },
        { id: 'n0', type: 'approval', message: 'Freigeben?', position: pos },
        { id: 'n1', ...KI_SCHRITT, position: pos },
      ],
      edges: [
        { id: 'e0', source: 'start', target: 'n0', sourceHandle: 'out' },
        { id: 'e1', source: 'n0', target: 'n1', sourceHandle: 'approved' },
      ],
    };
    wartenderLauf = {
      workflow_id: 3,
      status: 'waiting',
      started_by: 'system:cron',
      resume_state: {
        stack: [],
        visited: ['start', 'n0'],
        index: 1,
        pausedNodeId: 'n0',
        pausedNodeType: 'approval',
        vars: {},
      },
    };
    const r = await runWithRequestContext({ requestId: 'http-entscheidung' }, () =>
      resumeWorkflowRun(WF_RUN, 'approved', 'chefin')
    );
    expect(r.status).toBe('success');
    expect(gesendet()).toEqual(['lauf-k']);
    expect(verbrauch()[0]).toMatchObject({ requestId: 'lauf-k', workflowRunId: WF_RUN });
    // A run without an identifier (from before ADR 0466) would get the decision's — offered via COALESCE.
    const claim = queryMock.mock.calls.find(([sql]) =>
      /UPDATE app\.workflow_run SET status = 'running'/.test(sql as string)
    )!;
    expect(claim[0]).toMatch(/request_id = COALESCE\(request_id, \$3\)/);
    expect((claim[1] as unknown[])[2]).toBe('http-entscheidung');
  });

  it('ein alter Lauf ohne Kennung, fortgesetzt ohne Anfrage (Frist), bekommt eine eigene', async () => {
    workflowKonfig = {
      nodes: [
        { id: 'start', type: 'start', position: { x: 0, y: 0 } },
        { id: 'n0', type: 'approval', message: '?', position: { x: 0, y: 0 } },
      ],
      edges: [{ id: 'e0', source: 'start', target: 'n0', sourceHandle: 'out' }],
    };
    wartenderLauf = {
      workflow_id: 3,
      status: 'waiting',
      started_by: 'system:cron',
      resume_state: {
        stack: [],
        visited: ['start', 'n0'],
        index: 1,
        pausedNodeId: 'n0',
        pausedNodeType: 'approval',
        vars: {},
      },
    };
    fortsetzenKennung = null;
    await resumeWorkflowRun(WF_RUN, 'overdue', 'system:frist').catch(() => undefined);
    const claim = queryMock.mock.calls.find(([sql]) =>
      /UPDATE app\.workflow_run SET status = 'running'/.test(sql as string)
    )!;
    expect((claim[1] as unknown[])[2]).toMatch(UUID);
  });

  it('der Abruf im Takt legt den Lauf mit Kennung an, und der Start läuft in ihr', async () => {
    const db = { query: queryMock } as unknown as Parameters<typeof legeLaufAn>[0];
    await legeLaufAn(db, 3, { startedBy: 'system:abfrage', verantwortlich: null, startVars: {} });
    const [angelegt] = kennungAmLauf('workflow_run');
    expect(angelegt).toMatch(UUID);

    angelegterLauf = {
      workflow_id: 3,
      started_by: 'system:abfrage',
      verantwortlich: null,
      start_vars: {},
      config: { steps: [KI_SCHRITT] },
      request_id: angelegt,
    };
    await starteAngelegtenLauf(WF_RUN);
    const start = queryMock.mock.calls.find(([sql]) => /WITH alt AS/.test(sql as string))!;
    // A run created before ADR 0466 would get its identifier at start.
    expect(start[0]).toMatch(/request_id = COALESCE\(r\.request_id, \$3\)/);
    expect((start[1] as unknown[])[2]).toMatch(UUID);
    expect(gesendet()).toEqual([angelegt]);
  });

  it('eine Aktion ohne Anfrage bekommt eine eigene Kennung, ihr KI-Aufruf zählt zu ihrem Lauf', async () => {
    const r = await runAction(5, 12, {
      username: 'webhook',
      isAdmin: false,
      input: {},
      context: kontext(),
    });
    expect(r.status).toBe('success');
    const [kennung] = kennungAmLauf('application_action_run');
    expect(kennung).toMatch(UUID);
    expect(gesendet()).toEqual([kennung]);
    expect(verbrauch()).toEqual([
      { requestId: kennung, workflowRunId: null, actionRunId: ACTION_RUN, anCore: true },
    ]);
  });

  it('eine Aktion im Workflow trägt die Kennung des Workflow-Laufs und zählt zu beiden Läufen', async () => {
    workflowKonfig = { steps: [{ type: 'invoke_action', targetAppId: 5, actionId: 12 }] };
    await startWorkflow(3, { startedBy: 'system:cron' });
    const [kennung] = kennungAmLauf('workflow_run');
    expect(kennungAmLauf('application_action_run')).toEqual([kennung]);
    expect(verbrauch()).toEqual([
      { requestId: kennung, workflowRunId: WF_RUN, actionRunId: ACTION_RUN, anCore: true },
    ]);
  });
});

function kontext() {
  return {
    sys: {},
    user: { USERNAME: 'webhook', IS_ADMIN: false },
    app: { APP_ID: 5, APP_NAME: 'Demo' },
    page: { PAGE_ID: 0, PAGE_NAME: '', PAGE_SLUG: '', elements: {} },
    params: {},
    flow: {},
  } as unknown as import('@morfira/types').ContextTree;
}
