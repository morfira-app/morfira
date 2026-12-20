import { beforeEach, describe, expect, it, vi } from 'vitest';

/**
 * The rule for automations that an agent builds (ADR 0448) — without a database: the effect (the same
 * level as for actions), what is reachable without a human, the binding to an app, and the path of the
 * build assistant in the browser (follow-up question with code) next to the one over MCP (only a human). The documented case
 * through the real MCP server is shown by `agent-automatik-pg.test.ts`.
 */

const queryMock = vi.fn();
vi.mock('../db/pool.js', () => ({
  pool: { query: queryMock, connect: vi.fn(), on: vi.fn() },
  ddlPool: { query: queryMock },
  queryReadOnly: vi.fn(),
}));

const {
  workflowWirkung,
  aktionsWirkung,
  ohneMenschenErreichbar,
  aufrufText,
  bindungsProblem,
  wirkungText,
  wirkungSatz,
} = await import('../services/ai/agenten-automatik.js');
const { AGENT_TOOLS } = await import('../services/ai/tools.js');
const { bestaetigungsCode, verlangeBestaetigung } = await import('../services/ai/bestaetigung.js');
const { runWithCostBearer } = await import('../services/ai/cost-bearer.js');

const CONNECTOR = {
  id: 4,
  app_id: 1,
  name: 'dienst',
  is_active: true,
  freigegeben: true,
  config: {
    baseUrl: 'https://dienst.example',
    auth: { kind: 'none' },
    operations: [
      { key: 'anlegen', label: 'A', effect: 'write', method: 'POST', path: '/items', params: [] },
      { key: 'liste', label: 'L', effect: 'read', method: 'GET', path: '/items', params: [] },
    ],
  },
};

/** A small-scale database: connectors, actions, workflows, subscriptions. */
let workflows: Array<Record<string, unknown>> = [];
let aktionen: Array<Record<string, unknown>> = [];
beforeEach(() => {
  workflows = [];
  aktionen = [];
  queryMock.mockReset().mockImplementation(async (sql: string) => {
    if (/FROM app\.application_http_connector c/.test(sql)) return { rows: [CONNECTOR] };
    if (/FROM app\.workflow w/.test(sql)) return { rows: workflows };
    if (/webhook_token_hash IS NOT NULL AS webhook\s+FROM app\.application_action$/m.test(sql))
      return { rows: aktionen };
    if (/FROM app\.application_action WHERE app_id = ANY/.test(sql)) return { rows: [] };
    if (/FROM app\.workflow_subscription WHERE workflow_id = \$1 AND is_active/.test(sql))
      return { rows: [], rowCount: 0 };
    return { rows: [], rowCount: 1 };
  });
});

const graph = (...nodes: Array<Record<string, unknown>>) => ({
  nodes: [
    { id: 'start', type: 'start', position: { x: 0, y: 0 } },
    ...nodes.map((n, i) => ({ id: `n${i}`, position: { x: 0, y: 0 }, ...n })),
  ],
  edges: [],
});

describe('Wirkung eines Automatismus — dieselbe Stufe wie bei Aktionen, dazu fremdes Lesen', () => {
  it('eine schreibende Operation ist Außenwirkung — und eine lesende ohne Menschen auch (Korrekturrunde B)', async () => {
    const schreibt = await workflowWirkung(
      graph({ type: 'connector_call', targetAppId: 1, httpConnectorId: 4, operation: 'anlegen' }),
      'de'
    );
    expect(schreibt.aussen).toBe(true);
    // A writing operation is not justified once more as “reads”.
    expect(wirkungText(schreibt, 'de')).toBe('schreibt über die Operation „anlegen“');
    // English by default — the wording a model reads (Mehrsprachigkeit AP9).
    const englisch = await workflowWirkung(
      graph({ type: 'connector_call', targetAppId: 1, httpConnectorId: 4, operation: 'anlegen' })
    );
    expect(wirkungText(englisch)).toBe('writes through the operation "anlegen"');
    const liest = await workflowWirkung(
      graph({ type: 'connector_call', targetAppId: 1, httpConnectorId: 4, operation: 'liste' }),
      'de'
    );
    expect(liest.aussen).toBe(true);
    expect(wirkungText(liest, 'de')).toBe('liest ohne Menschen ein fremdes System über „liste“');
    const fremdeDb = await workflowWirkung(
      graph({ type: 'query', targetAppId: 1, connectorId: 9, query: 'SELECT 1', resultKey: 'r' }),
      'de'
    );
    expect(wirkungText(fremdeDb, 'de')).toBe(
      'liest ohne Menschen eine fremde Datenbank (Verbindung #9)'
    );
    const daten = await workflowWirkung(
      graph({ type: 'upsert_record', targetAppId: 1, collection: 'x', data: {} })
    );
    expect(daten).toEqual({ aussen: false, gruende: [] });
  });

  it('Workflow-eigene Schritte kennt die Stufe nicht — streng (Entscheidung im ADR)', async () => {
    const r = await workflowWirkung(graph({ type: 'approval', message: 'ok?' }));
    expect(r.aussen).toBe(true);
    expect(r.gruende[0]).toMatch(/unclassified step \(approval\)/);
  });

  it('eine Webhook-Aktion, auf deren Ereignisse ein Folge-Workflow hört, wirkt nach außen (Korrekturrunde A)', async () => {
    const harmlos = {
      nodes: [
        { id: 'start', type: 'start', position: { x: 0, y: 0 } },
        { id: 'n0', type: 'log', message: 'x', position: { x: 0, y: 0 } },
      ],
      edges: [],
    };
    queryMock.mockImplementation(async (sql: string) => {
      if (/FROM app\.workflow_subscription s/.test(sql))
        return {
          rows: [
            {
              workflow_id: 7,
              name: 'Protokoll',
              config: graph({ type: 'upsert_record', targetAppId: 1, collection: 'p', data: {} }),
              event_pattern: 'webhook:received',
              filter_config: { appId: 1 },
            },
            {
              workflow_id: 8,
              name: 'Melden',
              config: graph({ type: 'send_email', to: 'a@b.de', subject: 's', body: 'b' }),
              event_pattern: 'action:completed',
              filter_config: {},
            },
          ],
        };
      return { rows: [], rowCount: 0 };
    });
    const mitWebhook = await aktionsWirkung(1, harmlos, {
      actionId: 5,
      webhook: true,
      sprache: 'de',
    });
    // Strict: every follow-up workflow counts — even one that only writes records.
    expect(mitWebhook.aussen).toBe(true);
    // The action itself has no external effect; the follow-up workflows are listed by name, with what
    // they do (follow-up acceptance check, round 3).
    expect(mitWebhook.gruende).toEqual([]);
    expect(mitWebhook.folge).toEqual([
      'Folge-Workflow „Protokoll“ (#7), der nur Datensätze schreibt',
      'Folge-Workflow „Melden“ (#8), der selbst nach außen wirkt: wirkt nach außen (send_email)',
    ]);
    const satz = wirkungSatz(mitWebhook, 'de');
    expect(satz).toMatch(/^löst Folge-Workflow „Protokoll“ \(#7\), der nur Datensätze schreibt; /);
    expect(satz).not.toMatch(/^wirkt nach außen/);
    expect(satz).toMatch(/auf bestimmte Aktionen filtern \(Abo-Filter actionId\)/);
    // Without a webhook (called by a workflow) the action triggers no events.
    expect((await aktionsWirkung(1, harmlos, { actionId: 5 })).aussen).toBe(false);
  });
});

describe('Was ohne Menschen läuft', () => {
  it('Ereignis, Zeitplan, Abruf, ein Abo an einem manuellen und alles, was sie rufen', async () => {
    workflows = [
      {
        id: 1,
        trigger_type: 'event',
        is_active: true,
        abo: true,
        config: { nodes: [{ type: 'invoke_action', actionId: 10 }] },
      },
      { id: 2, trigger_type: 'manual', is_active: true, abo: true, config: {} },
      {
        id: 3,
        trigger_type: 'cron',
        is_active: true,
        abo: false,
        config: { nodes: [{ type: 'invoke_workflow', workflowId: 4 }] },
      },
      { id: 4, trigger_type: 'manual', is_active: false, abo: false, config: {} },
      { id: 5, trigger_type: 'manual', is_active: true, abo: false, config: {} },
      {
        id: 6,
        trigger_type: 'event',
        is_active: false,
        abo: true,
        config: { nodes: [{ type: 'invoke_action', actionId: 13 }] },
      },
    ];
    aktionen = [
      {
        id: 10,
        is_active: true,
        webhook: false,
        config: { nodes: [{ type: 'try', actionId: 11 }] },
      },
      { id: 11, is_active: true, webhook: false, config: {} },
      { id: 12, is_active: true, webhook: true, config: {} },
      { id: 13, is_active: true, webhook: false, config: {} },
    ];
    const r = await ohneMenschenErreichbar();
    expect([...r.workflows.keys()].sort()).toEqual([1, 2, 3, 4]);
    expect(r.workflows.get(4)).toBe('workflow:3');
    expect(aufrufText('workflow:3', 'de')).toBe('aufgerufen von Workflow #3');
    expect(aufrufText('action:10', 'en')).toBe('called by action #10');
    expect([...r.aktionen.keys()].sort()).toEqual([10, 11, 12]);
    expect(r.aktionen.get(11)).toBe('action:10');
    expect(r.aktionen.get(12)).toBe('webhook');
  });
});

describe('Gebunden an eine App (MCP-Bauen)', () => {
  it('jede Ziel-App, jedes Abo und der Abruf nennen die App', () => {
    const cfg = graph({ type: 'upsert_record', targetAppId: 1 });
    expect(bindungsProblem(1, { config: cfg, aboApps: [1] })).toBeNull();
    expect(bindungsProblem(1, { config: graph({ targetAppId: 2 }), aboApps: [1] })).toMatch(
      /target app 2/
    );
    expect(bindungsProblem(1, { config: cfg, aboApps: [null] })).toMatch(/no filterAppId/);
    expect(bindungsProblem(1, { config: cfg, aboApps: [3] })).toMatch(/listens to app 3/);
    expect(bindungsProblem(1, { config: cfg, aboApps: [], pollApp: 5 })).toMatch(/app 5/);
    expect(bindungsProblem(1, { config: graph({ type: 'log' }), aboApps: [] })).toMatch(
      /names no app/
    );
    // Correction round B: a connector step without a target app would see every instance-wide connector.
    expect(
      bindungsProblem(1, {
        config: graph(
          { type: 'connector_call', httpConnectorId: 4, operation: 'liste' },
          { type: 'upsert_record', targetAppId: 1 }
        ),
        aboApps: [1],
      })
    ).toMatch(/connector_call\) has no targetAppId/);
    expect(bindungsProblem(1, { config: cfg, aboApps: [], poll: true, pollApp: null })).toMatch(
      /poll trigger names no app/
    );
  });
});

describe('Rückfrage mit Code — im Browser ja, über MCP ehrlich „nur ein Mensch“', () => {
  const tool = (n: string) => AGENT_TOOLS.find((t) => t.definition.name === n)!;
  const schreibend = {
    type: 'connector_call',
    targetAppId: 1,
    httpConnectorId: 4,
    operation: 'anlegen',
  };

  it('Bau-Assistent: create_workflow mit Ereignis und Außenwirkung entsteht aus, der Hinweis nennt den Code-Weg', async () => {
    let insert: unknown[] = [];
    queryMock.mockImplementation(async (sql: string, p: unknown[]) => {
      if (/FROM app\.application_http_connector c/.test(sql)) return { rows: [CONNECTOR] };
      if (/FROM app\.application_http_connector WHERE/.test(sql))
        return { rows: [{ ...CONNECTOR }] };
      if (/INSERT INTO app\.workflow \(/.test(sql)) {
        insert = p;
        return { rows: [{ id: 77 }] };
      }
      return { rows: [], rowCount: 1 };
    });
    const out = JSON.parse(
      await runWithCostBearer(
        { bearer: 'admin', verantwortlich: 'admin', ausfuehrend: 'bau-assistent' },
        () =>
          tool('create_workflow').handler(
            { name: 'F', triggerEvent: 'action:completed', filterAppId: 1, steps: [schreibend] },
            { appId: 1, username: 'admin', confirmations: [] }
          )
      )
    ) as { isActive: boolean; note: string };
    expect(out.isActive).toBe(false);
    expect(out.note).toMatch(/confirming update_workflow isActive: true/);
    expect(insert[6]).toBe(false);
    expect(JSON.parse(insert[7] as string)).toMatchObject({
      ausfuehrend: 'bau-assistent',
      agent: 'admin',
      werkzeug: 'create_workflow',
    });
  });

  it('Bau-Assistent: einschalten fragt nach — mit dem Code des Menschen schaltet es ein, „bestätigt“', async () => {
    const config = graph(schreibend);
    let update: unknown[] | null = null;
    queryMock.mockImplementation(async (sql: string, p: unknown[]) => {
      if (/FROM app\.application_http_connector c/.test(sql)) return { rows: [CONNECTOR] };
      if (
        /SELECT name, config, is_active, trigger_type, trigger_config FROM app\.workflow/.test(sql)
      )
        return {
          rows: [
            { name: 'F', config, is_active: false, trigger_type: 'event', trigger_config: {} },
          ],
        };
      if (/UPDATE app\.workflow SET/.test(sql)) {
        update = p;
        return { rows: [], rowCount: 1 };
      }
      if (/FROM app\.application_http_connector WHERE/.test(sql))
        return { rows: [{ ...CONNECTOR }] };
      return { rows: [], rowCount: 1 };
    });
    const ctx = { appId: 1, username: 'admin', confirmations: [] as never[] };
    const offen = JSON.parse(
      await tool('update_workflow').handler({ workflowId: 9, isActive: true }, ctx)
    ) as { executed: boolean; confirmationRequired: boolean };
    expect(offen).toMatchObject({ executed: false, confirmationRequired: true });
    expect(update).toBeNull();
    const code = bestaetigungsCode(
      { username: 'admin' },
      1,
      'update_workflow',
      `9\n${JSON.stringify({})}\n${JSON.stringify(config)}`
    );
    await runWithCostBearer(
      { bearer: 'admin', verantwortlich: 'admin', ausfuehrend: 'bau-assistent' },
      () =>
        tool('update_workflow').handler(
          { workflowId: 9, isActive: true },
          { ...ctx, humanMessage: `AKTIVIEREN ${code}` }
        )
    );
    expect(update).not.toBeNull();
    expect(update![2]).toBe(true);
    expect(JSON.parse(update![6] as string)).toMatchObject({ von: 'admin', art: 'bestaetigt' });
  });

  it('über MCP verspricht keine Rückfrage einen späteren Versuch (Nachabnahme, Punkt 6)', () => {
    const r = JSON.parse(
      verlangeBestaetigung(
        { username: 'admin', confirmations: [], kanal: 'mcp' },
        { werkzeug: 'add_element', appId: 1, ziel: 'x', wort: 'SENDEN', beschreibung: 'Quelle X' }
      )!
    ) as { note: string; humanRequired: boolean };
    expect(r.humanRequired).toBe(true);
    expect(r.note).not.toMatch(/next run|call this tool again/);
    expect(r.note).toMatch(/Only a human can do it, in Morfira itself/);
    expect(r.note).toMatch(/Quelle X/);
  });
});
