import { describe, it, expect, vi, beforeAll, afterAll, beforeEach, afterEach } from 'vitest';
import request from 'supertest';
import { createServer, type Server } from 'node:http';
import type { AddressInfo } from 'node:net';
import type { HttpConnectorConfig } from '@morfira/zod-schemas';
import { connectorCallStepSchema, normalizeWorkflowConfig } from '@morfira/zod-schemas';

/**
 * Guard for ADR 0440 § 3 (correction round 2, N-H1): **The text of a counterpart never reaches a
 * non-admin** — through no exit, not even nested.
 *
 * A real counterpart in the process answers with an unmistakable canary value. The whole chain is
 * driven with the real engines: action (direct, `onError: skip`, `try`, `for_each … collect`,
 * `invoke_action`) and workflow (`invoke_action`, `for_each … collect`, `parallel`, direct step).
 * The fake database remembers what the engines write into the run tables; the run routes
 * for users read exactly that back. **Every** exit a non-admin reaches is checked:
 * start response including `vars`, SSE to the trigger, single run, run list with steps, status matrix,
 * user log, user assistant `run_action` (the same core as the MCP tool
 * `apps_run_action`) and the MCP read tool.
 *
 * Positive control: the counterpart **did** say the value — stored in `error_info.gegenstelle`,
 * and an admin sees it in the same routes. Otherwise “appears nowhere” would be worthless.
 */

const queryMock = vi.fn();
const clientQueryMock = vi.fn(async () => ({ rows: [], rowCount: 0 }));
vi.mock('../db/pool.js', () => ({
  pool: {
    query: queryMock,
    connect: vi.fn(async () => ({ query: clientQueryMock, release: vi.fn() })),
    on: vi.fn(),
  },
  queryReadOnly: vi.fn().mockResolvedValue({ rows: [] }),
  checkDbConnection: vi.fn().mockResolvedValue(true),
}));

const sseMock = vi.fn();
vi.mock('../services/sse-manager.js', async (importOriginal) => {
  const mod = await importOriginal<typeof import('../services/sse-manager.js')>();
  return { ...mod, sendToUser: (...a: unknown[]) => sseMock(...a) };
});

const { createApp } = await import('../app.js');
const { signToken } = await import('../middleware/auth.js');
const { runAction } = await import('../services/actions/engine.js');
const { startWorkflow } = await import('../services/workflows/engine.js');
const { fuehreAktionGestuftAus } = await import('../services/ai/tools-daten.js');
const { runInDatenLauf } = await import('../services/records/daten-lauf.js');
const { callHttpConnectorTool } = await import('../mcp/read-tools.js');
const { SCOPE_CONNECTORS_READ } = await import('../mcp/client.js');
const { buildSystemContextTree } = await import('../services/context.js');
const { getStepHandler } = await import('../services/actions/registry.js');
const { schrittFehlerInfo, SchrittFehler } = await import('../services/schritt-fehler.js');
const { response } = await import('./helpers/http-response.js');
const { resetOAuth2TokenCache } = await import('../services/http-connectors/oauth2-client.js');
await import('../services/actions/steps-io.js');
await import('../services/workflows/steps.js');

const app = createApp();
const token = (isAdmin: boolean) =>
  signToken({
    userId: isAdmin ? 1 : 2,
    username: isAdmin ? 'admin' : 'anwender',
    displayName: 'X',
    domain: 'morfira',
    roles: [isAdmin ? 'admin' : 'user'],
    isAdmin,
    isSuperAdmin: isAdmin,
  });

/** What the counterpart says — must not reach any non-admin. */
const KANARIE = 'KANARIE-gegenstelle-Zq81Lw';

// ── Counterpart ──────────────────────────────────────────────────────────────────────────────

let server: Server;
let basis = '';
beforeAll(async () => {
  server = createServer((req, res) => {
    const url = req.url ?? '/';
    if (url.startsWith('/seiten')) {
      // Paging without `expectOk` (free step): first page fine, the second an error response.
      if (url.includes('seite=2')) {
        res.writeHead(503, { 'content-type': 'application/json' });
        res.end(JSON.stringify({ message: KANARIE }));
        return;
      }
      res.writeHead(200, { 'content-type': 'application/json' });
      res.end(JSON.stringify([{ id: 1 }]));
      return;
    }
    res.writeHead(500, { 'content-type': 'application/json' });
    res.end(JSON.stringify({ error: { message: KANARIE } }));
  });
  await new Promise<void>((r) => server.listen(0, '127.0.0.1', r));
  basis = `http://127.0.0.1:${(server.address() as AddressInfo).port}`;
});
afterAll(async () => {
  await new Promise<void>((r) => server.close(() => r()));
});

const connector = (): HttpConnectorConfig => ({
  baseUrl: basis,
  allowPrivateHosts: ['127.0.0.1'],
  auth: { kind: 'none' },
  operations: [
    {
      key: 'lesen',
      label: 'Lesen',
      effect: 'read',
      method: 'GET',
      path: '/kaputt',
      params: [],
      errorPaths: ['error.message'],
    },
  ],
});

// ── Database (fake, with memory for the run tables) ──────────────────────────────────────────

type Zeile = Record<string, unknown>;
const tabellen = {
  aktionsLaeufe: [] as Zeile[],
  aktionsSchritte: [] as Zeile[],
  wfLaeufe: [] as Zeile[],
  wfSchritte: [] as Zeile[],
};

/** Actions of app 1. Action 1 fails on the counterpart; the others wrap it. */
const AKTIONEN: Record<number, unknown> = {
  1: { steps: [{ type: 'connector_call', httpConnectorId: 1, operation: 'lesen' }] },
  2: {
    steps: [
      {
        type: 'connector_call',
        httpConnectorId: 1,
        operation: 'lesen',
        onError: 'skip',
        resultKey: 'antwort',
      },
    ],
  },
  3: { steps: [{ type: 'try', actionId: 1, errorKey: 'fehler' }] },
  4: {
    steps: [
      {
        type: 'for_each',
        actionId: 1,
        sourceKey: 'zeilen',
        itemVar: 'z',
        onItemError: 'collect',
        errorKey: 'gescheitert',
      },
    ],
  },
  5: { steps: [{ type: 'invoke_action', actionId: 1 }] },
  6: {
    steps: [
      {
        type: 'http_request',
        method: 'GET',
        url: '/seiten',
        httpConnectorId: 1,
        paginate: { mode: 'page', pageParam: 'seite', maxPages: 3 },
      },
    ],
  },
};

/** Workflows whose steps call action 1 (or ask the counterpart themselves). */
const WORKFLOWS: Record<number, unknown> = {
  10: { steps: [{ type: 'invoke_action', targetAppId: 1, actionId: 1 }] },
  11: {
    steps: [
      {
        type: 'for_each',
        targetAppId: 1,
        actionId: 1,
        sourceKey: 'zeilen',
        itemVar: 'z',
        onItemError: 'collect',
        errorKey: 'gescheitert',
      },
    ],
  },
  12: { steps: [{ type: 'parallel', branches: [{ targetAppId: 1, actionId: 1 }] }] },
  13: {
    steps: [{ type: 'connector_call', httpConnectorId: 1, operation: 'lesen', targetAppId: 1 }],
  },
  14: { steps: [{ type: 'invoke_workflow', workflowId: 10 }] },
};
const wfConfig = (id: number) => normalizeWorkflowConfig(WORKFLOWS[id]);

function laufZeile(r: Zeile): Zeile {
  const wfId = Number(r['workflow_id']);
  return {
    ...r,
    workflow_name: `WF ${wfId}`,
    name: `WF ${wfId}`,
    config: wfConfig(wfId),
    started_at: new Date(),
    finished_at: new Date(),
  };
}

function datenbank(sql: string, p: unknown[]): { rows: Zeile[]; rowCount?: number } {
  // ── Access for the user (role editor, the workflows hang on a page) ──
  if (/application_user_role/.test(sql)) return { rows: [{ total: '1', role: 'editor' }] };
  if (/SELECT EXISTS/.test(sql)) return { rows: [{ ok: true }] };
  if (/FROM app\.application_page_element e/.test(sql))
    return {
      rows: Object.keys(WORKFLOWS).map((id, i) => ({
        id: 100 + i,
        page_id: 1,
        element_type: 'workflow-trigger',
        ref_name: null,
        config: { workflowId: Number(id) },
        data_source: null,
        sort_order: i,
        slug: 'start',
        meta: {},
      })),
    };
  if (/application_http_connector/.test(sql))
    return { rows: [{ id: 1, app_id: 1, name: 'dienst', config: connector(), is_active: true }] };

  // ── Actions ──
  if (/SELECT config FROM app\.application_action\b/.test(sql))
    return { rows: [{ config: AKTIONEN[Number(p[0])] }], rowCount: 1 };
  if (/INSERT INTO app\.application_action_run_step/.test(sql)) {
    const id = tabellen.aktionsSchritte.length + 1;
    tabellen.aktionsSchritte.push({
      id,
      run_id: p[0],
      step_index: p[1],
      step_type: p[2],
      node_id: p[3],
      status: 'pending',
    });
    return { rows: [{ id }] };
  }
  if (/UPDATE app\.application_action_run_step SET/.test(sql)) {
    const z = tabellen.aktionsSchritte[Number(p[3]) - 1];
    if (z) Object.assign(z, { status: p[0], output: p[1], error: p[2], error_info: json(p[4]) });
    return { rows: [], rowCount: 1 };
  }
  if (/INSERT INTO app\.application_action_run\b/.test(sql)) {
    const id = tabellen.aktionsLaeufe.length + 1;
    tabellen.aktionsLaeufe.push({ id, action_id: p[0], app_id: p[1], started_by: p[2] });
    return { rows: [{ id }] };
  }
  if (/UPDATE app\.application_action_run SET/.test(sql)) {
    const z = tabellen.aktionsLaeufe[Number(p[3]) - 1];
    if (z) Object.assign(z, { status: p[0], result: p[1], error: p[2], error_info: json(p[4]) });
    return { rows: [], rowCount: 1 };
  }
  if (/FROM app\.application_action_run r/.test(sql)) {
    const z = tabellen.aktionsLaeufe[Number(p[0]) - 1];
    return { rows: z ? [{ ...z, app_name: 'Demo', object_name: 'Aktion' }] : [] };
  }
  if (/FROM app\.application_action_run_step WHERE run_id/.test(sql))
    return { rows: tabellen.aktionsSchritte.filter((s) => s['run_id'] === p[0]) };

  // ── Workflows ──
  if (/SELECT verantwortlich FROM app\.workflow\b/.test(sql)) return { rows: [] };
  if (/SELECT config FROM app\.workflow\b/.test(sql))
    return { rows: [{ config: wfConfig(Number(p[0])) }] };
  if (/SELECT id, name, config FROM app\.workflow WHERE id/.test(sql))
    return { rows: [{ id: p[0], name: `WF ${String(p[0])}`, config: wfConfig(Number(p[0])) }] };
  if (/INSERT INTO app\.workflow_run_step/.test(sql)) {
    const id = tabellen.wfSchritte.length + 1;
    tabellen.wfSchritte.push({
      id,
      run_id: p[0],
      step_index: p[1],
      step_type: p[2],
      node_id: p[3],
      status: 'pending',
    });
    return { rows: [{ id }] };
  }
  if (/UPDATE app\.workflow_run_step SET status = \$1, output = \$2/.test(sql)) {
    const z = tabellen.wfSchritte[Number(p[3]) - 1];
    if (z) Object.assign(z, { status: p[0], output: p[1], error: p[2], error_info: json(p[6]) });
    return { rows: [], rowCount: 1 };
  }
  if (/INSERT INTO app\.workflow_run\b/.test(sql)) {
    const id = tabellen.wfLaeufe.length + 1;
    tabellen.wfLaeufe.push({ id, workflow_id: p[0], status: 'running', started_by: p[2] });
    return { rows: [{ id }] };
  }
  if (/UPDATE app\.workflow_run SET status = \$1, error = \$2/.test(sql)) {
    const z = tabellen.wfLaeufe[Number(p[2]) - 1];
    if (z)
      Object.assign(z, { status: p[0], error: p[1], vars: json(p[3]), error_info: json(p[4]) });
    return { rows: [], rowCount: 1 };
  }
  if (/FROM app\.workflow_run_step/.test(sql)) {
    const ids = Array.isArray(p[0]) ? (p[0] as number[]) : [Number(p[0])];
    return { rows: tabellen.wfSchritte.filter((s) => ids.includes(Number(s['run_id']))) };
  }
  if (/SELECT r\.workflow_id FROM app\.workflow_run r/.test(sql)) {
    const z = tabellen.wfLaeufe[Number(p[0]) - 1];
    return { rows: z ? [{ workflow_id: z['workflow_id'] }] : [] };
  }
  if (
    /FROM app\.workflow_run r JOIN app\.workflow w ON w\.id = r\.workflow_id\s+WHERE r\.id = \$1/.test(
      sql
    )
  ) {
    const z = tabellen.wfLaeufe[Number(p[0]) - 1];
    return { rows: z ? [laufZeile(z)] : [] };
  }
  if (/FROM app\.workflow_run r\s+JOIN app\.workflow w/.test(sql))
    return { rows: tabellen.wfLaeufe.map(laufZeile) };
  if (/FROM app\.workflow_run\s+WHERE workflow_id = \$1/.test(sql))
    return {
      rows: tabellen.wfLaeufe.filter((r) => r['workflow_id'] === p[0]).map(laufZeile),
    };
  return { rows: [], rowCount: 0 };
}

function json(v: unknown): unknown {
  return v === null || v === undefined ? null : JSON.parse(String(v));
}

beforeEach(() => {
  resetOAuth2TokenCache();
  sseMock.mockReset();
  for (const t of Object.values(tabellen)) t.length = 0;
  queryMock.mockReset();
  queryMock.mockImplementation(async (sql: string, p: unknown[] = []) => datenbank(String(sql), p));
});

// ── Traces ───────────────────────────────────────────────────────────────────────────────────

const kontext = (isAdmin: boolean) =>
  buildSystemContextTree({ appId: 1, username: isAdmin ? 'admin' : 'anwender', isAdmin });

/** Everything handed to a non-admin as one text — including any errors attached to it. */
function alsText(x: unknown): string {
  if (x instanceof Error) {
    return [String(x), x.message, x.stack ?? '', JSON.stringify(x)].join('\n');
  }
  return typeof x === 'string' ? x : JSON.stringify(x);
}

function sauber(ausgang: string, x: unknown) {
  expect(alsText(x), `${ausgang}: Text der Gegenstelle an einen Nicht-Admin`).not.toContain(
    KANARIE
  );
}

/** SSE to the trigger (only to them — admins get nothing here). */
function sseAnAnwender(): unknown[] {
  return sseMock.mock.calls.filter(([an]) => an === 'anwender').map(([, ...rest]) => rest);
}

/** Positive control: the counterpart said the value, and it is stored in the parts. */
function gespeichert(): string {
  return JSON.stringify([
    ...tabellen.aktionsLaeufe.map((z) => z['error_info']),
    ...tabellen.aktionsSchritte.map((z) => z['error_info']),
    ...tabellen.wfLaeufe.map((z) => z['error_info']),
    ...tabellen.wfSchritte.map((z) => z['error_info']),
  ]);
}

/** The stored text (column `error`) is neutral — in all four run tables. */
function textSpaltenNeutral() {
  const texte = [
    ...tabellen.aktionsLaeufe,
    ...tabellen.aktionsSchritte,
    ...tabellen.wfLaeufe,
    ...tabellen.wfSchritte,
  ].map((z) => String(z['error'] ?? ''));
  for (const t of texte) expect(t).not.toContain(KANARIE);
}

// ── Actions ──────────────────────────────────────────────────────────────────────────────────

describe('Aktion: Start-Antwort samt vars, SSE, gespeicherter Text', () => {
  it.each([
    [1, 'direkt'],
    [2, 'onError: skip (Umschlag unter resultKey)'],
    [3, 'try (errorKey)'],
    [4, 'for_each … collect (errorKey)'],
    [5, 'invoke_action'],
    [6, 'http_request beim Blättern ohne expectOk'],
  ])('Aktion %i — %s', async (id) => {
    const r = await runAction(1, id, {
      context: kontext(false),
      isAdmin: false,
      username: 'anwender',
      input: { vars: { zeilen: ['a'] } },
    });
    // `res.json({ data: result })` — this is how the result goes to the browser.
    sauber('Start-Antwort', JSON.parse(JSON.stringify({ data: r })));
    sauber('SSE', sseAnAnwender());
    textSpaltenNeutral();
    expect(gespeichert(), 'Positivkontrolle').toContain(KANARIE);
  });

  it('Umschlag und gefangene Fehler tragen die Art, nie die Gegenstelle — auch für Admins', async () => {
    for (const id of [2, 3, 4]) {
      const r = await runAction(1, id, {
        context: kontext(true),
        isAdmin: true,
        username: 'admin',
        input: { vars: { zeilen: ['a'] } },
      });
      expect(r.status).toBe('success');
      // The variables flow on (records, mails, users) — the plain text has no business there.
      expect(JSON.stringify(r.vars)).not.toContain(KANARIE);
      // `try` stores the text under `errorKey` (existing), the kind is in its output.
      if (id !== 3) expect(JSON.stringify(r.vars)).toContain('"art":"connector_status"');
    }
  });

  it('Positivkontrolle: Ein Admin sieht die Meldung der Gegenstelle in der Start-Antwort', async () => {
    const r = await runAction(1, 1, {
      context: kontext(true),
      isAdmin: true,
      username: 'admin',
      input: {},
    });
    expect(r.error).toContain(KANARIE);
    expect(r.errorInfo?.gegenstelle).toBe(KANARIE);
  });
});

// ── Workflows ────────────────────────────────────────────────────────────────────────────────

async function alleWorkflows() {
  for (const id of [10, 11, 12, 13, 14]) {
    await startWorkflow(id, { startedBy: 'anwender', initialVars: { zeilen: ['a'] } });
  }
  // Workflow 14 calls 10 as a sub-workflow: six runs.
  expect(tabellen.wfLaeufe).toHaveLength(6);
}

describe('Workflow: invoke_action, for_each … collect, parallel, invoke_workflow, direkter Schritt', () => {
  it('gespeichert: neutraler Text, die Teile tragen Art und Gegenstelle durch jede Verschachtelung', async () => {
    await alleWorkflows();
    textSpaltenNeutral();
    for (const lauf of tabellen.wfLaeufe.filter((z) => z['status'] === 'error')) {
      expect(lauf['error_info'], `Lauf ${String(lauf['workflow_id'])}`).toMatchObject({
        art: 'connector_status',
        gegenstelle: KANARIE,
      });
    }
    // for_each … collect: the run succeeds, the collected row carries the kind without the counterpart.
    const gesammelt = tabellen.wfLaeufe.find((z) => z['workflow_id'] === 11)!;
    expect(gesammelt['status']).toBe('success');
    expect(JSON.stringify(gesammelt['vars'])).toContain('"art":"connector_status"');
    expect(JSON.stringify(gesammelt['vars'])).not.toContain(KANARIE);
    // The called action reports to the workflow's trigger — as a user.
    sauber('SSE aus Workflow-Aktionen', sseAnAnwender());
  });

  it('Lauf-Routen für Anwender: Liste mit Schritten, Einzellauf, Status-Matrix, Protokoll', async () => {
    await alleWorkflows();
    const als = (isAdmin: boolean, pfad: string) =>
      request(app)
        .get(pfad)
        .set('Authorization', `Bearer ${token(isAdmin)}`);

    const pfade = [
      '/api/apps/1/workflow-runs?withSteps=1&limit=50',
      ...tabellen.wfLaeufe.flatMap((z) => [
        `/api/apps/1/workflow-runs/${String(z['id'])}`,
        `/api/apps/1/workflow-runs/${String(z['id'])}/protocol`,
      ]),
      ...[10, 11, 12, 13, 14].map((id) => `/api/apps/1/workflow-status?workflowId=${id}`),
    ];
    for (const pfad of pfade) {
      const res = await als(false, pfad);
      expect(res.status, pfad).toBe(200);
      sauber(pfad, res.body);
    }
    // Positive control: the same routes give an admin the counterpart's message.
    const admin = await als(true, `/api/apps/1/workflow-runs/1`);
    expect(JSON.stringify(admin.body)).toContain(KANARIE);
    const liste = await als(false, '/api/apps/1/workflow-runs?withSteps=1&limit=50');
    expect(JSON.stringify(liste.body)).toContain('"art":"connector_status"');
  });
});

// ── Assistants and MCP ───────────────────────────────────────────────────────────────────────

describe('Anwender-Assistent run_action (auch der Kern von MCP apps_run_action)', () => {
  it.each([1, 3, 5])('Aktion %i — Antwort samt Lauf-Schritten', async (id) => {
    const out = await runInDatenLauf(77, () =>
      fuehreAktionGestuftAus({
        appId: 1,
        actionId: id,
        aktion: {
          name: 'Aktion',
          risk: { level: 'autonomous', reasons: [] },
          params: [],
          paramsUsed: [],
        } as never,
        rohParams: {},
        ctx: { username: 'anwender', runId: 77, humanMessage: undefined, confirmations: [] },
        context: kontext(false),
        isAdmin: false,
      })
    );
    sauber('Anwender-Assistent', out);
    expect(gespeichert(), 'Positivkontrolle').toContain(KANARIE);
  });
});

describe('MCP-Lesewerkzeug apps_call_http_connector', () => {
  it('die Fehlerantwort nennt den Status, nicht den Text der Gegenstelle', async () => {
    const client = {
      id: 9,
      name: 'pruefung',
      scopes: [SCOPE_CONNECTORS_READ],
      appIds: [],
      fachrolle: null,
      verantwortlich: 'admin',
    } as unknown as Parameters<typeof callHttpConnectorTool>[1];
    queryMock.mockImplementation(async (sql: string, p: unknown[] = []) =>
      /SELECT id FROM app\.application WHERE slug|FROM app\.application WHERE/.test(String(sql)) &&
      !/application_http_connector/.test(String(sql))
        ? { rows: [{ id: 1, slug: 'demo', mcp_tools: true, meta: { mcpTools: true } }] }
        : /AGENT_TOOLS_ENABLED/.test(String(sql))
          ? // Without an approval of the app the tool would never reach the counterpart (so until ADR 0446).
            { rows: [{ value: 'true' }] }
          : /SELECT id FROM app\.application_http_connector/.test(String(sql))
            ? { rows: [{ id: 1 }] }
            : datenbank(String(sql), p)
    );
    // The connector has operations: reading goes through the reading operation (ADR 0446).
    const out = await callHttpConnectorTool(
      { app: 'demo', connector: 'dienst', operation: 'lesen' },
      client
    );
    sauber('MCP', out);
    expect(JSON.stringify(out)).toContain('HTTP 500');
    // The free path is closed on this connector — it too says nothing about the counterpart.
    const frei = await callHttpConnectorTool(
      { app: 'demo', connector: 'dienst', path: '/kaputt' },
      client
    );
    sauber('MCP', frei);
    expect(JSON.stringify(frei)).toContain('declares operations');
  });
});

// ── The message itself ───────────────────────────────────────────────────────────────────────

describe('String(err) / err.message eines Schrittfehlers mit Gegenstelle', () => {
  it('connector_status: neutral, die Gegenstelle nur in den Teilen', async () => {
    const step = connectorCallStepSchema.parse({
      type: 'connector_call',
      httpConnectorId: 1,
      operation: 'lesen',
    });
    let err: unknown;
    try {
      await getStepHandler('connector_call')!(step, {
        context: kontext(true),
        vars: {},
        isAdmin: true,
      } as unknown as Parameters<NonNullable<ReturnType<typeof getStepHandler>>>[1]);
    } catch (e) {
      err = e;
    }
    expect(err).toBeInstanceOf(SchrittFehler);
    expect(String(err)).not.toContain(KANARIE);
    expect((err as Error).message).not.toContain(KANARIE);
    expect(schrittFehlerInfo(err)?.gegenstelle).toBe(KANARIE);
  });

  describe('connector_token: die Beschreibung des Autorisierungsservers', () => {
    afterEach(() => vi.unstubAllGlobals());

    it('steht nur in den Teilen — auch wenn der Schritt als Admin läuft (Workflow)', async () => {
      vi.stubGlobal(
        'fetch',
        vi.fn(async () =>
          response({
            status: 400,
            body: JSON.stringify({ error: 'invalid_client', error_description: KANARIE }),
            contentType: 'application/json',
          })
        )
      );
      process.env['APP_SECRET_KANARIE_CLIENT'] = 'geheim-xyz';
      const { allowPrivateHosts: _ohne, ...rest } = connector();
      void _ohne;
      const oauth: HttpConnectorConfig = {
        ...rest,
        baseUrl: 'https://93.184.216.34',
        auth: {
          kind: 'oauth2_client',
          tokenUrl: 'https://93.184.216.35/token',
          clientIdRef: 'client',
          clientSecretRef: '${secret:env:APP_SECRET_KANARIE_CLIENT}',
        },
      };
      queryMock.mockImplementation(async (sql: string, p: unknown[] = []) =>
        /application_http_connector/.test(String(sql))
          ? { rows: [{ id: 1, app_id: 1, name: 'dienst', config: oauth, is_active: true }] }
          : datenbank(String(sql), p)
      );
      const step = connectorCallStepSchema.parse({
        type: 'connector_call',
        httpConnectorId: 1,
        operation: 'lesen',
      });
      let err: unknown;
      try {
        await getStepHandler('connector_call')!(step, {
          context: kontext(true),
          vars: {},
          isAdmin: true,
        } as unknown as Parameters<NonNullable<ReturnType<typeof getStepHandler>>>[1]);
      } catch (e) {
        err = e;
      }
      expect(String(err)).not.toContain(KANARIE);
      expect(schrittFehlerInfo(err)).toMatchObject({ art: 'connector_token' });
      expect(schrittFehlerInfo(err)?.gegenstelle).toContain(KANARIE);
    });

    it('verbundenes Konto (ADR 0442): invalid_grant ⇒ eigene Art, Text des Anbieters nur in den Teilen; unverbunden ⇒ ohne Gegenstelle', async () => {
      const { setOAuth2UserStore } = await import('../services/http-connectors/oauth2-user.js');
      const { testSpeicher } = await import('./helpers/oauth2-user-speicher.js');
      const { encryptSecret } = await import('../services/secrets/crypto.js');
      const vorherKey = process.env['SECRETS_KEY'];
      process.env['SECRETS_KEY'] = 'kanarie-secrets-key-0123456789abcdef';
      process.env['APP_SECRET_KANARIE_CLIENT'] = 'geheim-xyz';
      const tokenUrl = 'https://93.184.216.35/token';
      const { allowPrivateHosts: _ohne, ...rest } = connector();
      void _ohne;
      const konto: HttpConnectorConfig = {
        ...rest,
        baseUrl: 'https://93.184.216.34',
        auth: {
          kind: 'oauth2_user',
          authorizeUrl: 'https://93.184.216.35/authorize',
          tokenUrl,
          clientIdRef: 'client',
          clientSecretRef: '${secret:env:APP_SECRET_KANARIE_CLIENT}',
        },
      };
      queryMock.mockImplementation(async (sql: string, p: unknown[] = []) =>
        /application_http_connector\b/.test(String(sql))
          ? { rows: [{ id: 1, app_id: 1, name: 'dienst', config: konto, is_active: true }] }
          : datenbank(String(sql), p)
      );
      vi.stubGlobal(
        'fetch',
        vi.fn(async () =>
          response({
            status: 400,
            body: JSON.stringify({ error: 'invalid_grant', error_description: KANARIE }),
            contentType: 'application/json',
          })
        )
      );
      const lauf = async () => {
        try {
          await getStepHandler('connector_call')!(
            connectorCallStepSchema.parse({
              type: 'connector_call',
              httpConnectorId: 1,
              operation: 'lesen',
            }),
            { context: kontext(true), vars: {}, isAdmin: true } as unknown as Parameters<
              NonNullable<ReturnType<typeof getStepHandler>>
            >[1]
          );
        } catch (e) {
          return e;
        }
        return null;
      };
      try {
        resetOAuth2TokenCache();
        const speicher = testSpeicher();
        speicher.verbindungen.set(1, {
          connectorId: 1,
          generation: 1,
          refreshCiphertext: encryptSecret('erneuerung', process.env['SECRETS_KEY']!),
          tokenUrl,
          clientId: 'client',
          revocationUrl: null,
          issuer: null,
          clientSecretRef: '${secret:env:APP_SECRET_KANARIE_CLIENT}',
          grantedScope: null,
          account: { source: 'none' },
          connectedBy: 'admin',
          connectedAt: new Date().toISOString(),
          refreshedAt: null,
          status: 'connected',
          statusReason: null,
        });
        setOAuth2UserStore(speicher);
        const err = await lauf();
        expect(String(err)).not.toContain(KANARIE);
        expect((err as Error).message).not.toContain(KANARIE);
        expect(schrittFehlerInfo(err)).toMatchObject({
          art: 'connector_reconnect',
          teile: { grund: 'invalid_grant' },
        });
        expect(schrittFehlerInfo(err)?.gegenstelle).toContain(KANARIE);

        setOAuth2UserStore(testSpeicher());
        const ohne = await lauf();
        expect(schrittFehlerInfo(ohne)).toMatchObject({ art: 'connector_not_connected' });
        expect(schrittFehlerInfo(ohne)?.gegenstelle).toBeUndefined();
      } finally {
        setOAuth2UserStore(undefined);
        if (vorherKey === undefined) delete process.env['SECRETS_KEY'];
        else process.env['SECRETS_KEY'] = vorherKey;
      }
    });
  });
});
