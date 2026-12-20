import { describe, it, expect, vi, beforeEach } from 'vitest';
import request from 'supertest';

/**
 * ADR 0254: third-party agents trigger the actions of the pages via MCP. Checked through the route
 * `/mcp`, not through the handlers: the account has to travel from the token check all the way
 * into the engine.
 *
 *  - **Tools** only with `actions:invoke` **and** explicitly chosen apps.
 *  - **Offered** is what a page offers, what an editor would be allowed to trigger and what can be
 *  undone immediately; anything requiring consent or reading page values only as `onlyInUi`.
 *  - **Every call is a run** (kind `mcp`); without it nothing writes. The engine runs in the data
 *  run, with the account as originator and without admin rights.
 *  - **Undo** only of one's own run.
 *
 * The database is mocked; answers are chosen by SQL fragments.
 */

delete process.env['APPS_MCP_TOKEN'];

const queryMock = vi.fn();
vi.mock('../db/pool.js', () => ({
  pool: { query: queryMock, connect: vi.fn(), on: vi.fn() },
  ddlPool: { query: vi.fn(), connect: vi.fn(), on: vi.fn() },
  queryReadOnly: vi.fn().mockResolvedValue({ rows: [], rowCount: 0 }),
  checkDbConnection: vi.fn().mockResolvedValue(true),
}));
const runActionMock = vi.fn();
vi.mock('../services/actions/engine.js', () => ({ runAction: runActionMock }));
vi.mock('../services/monitoring-service.js', () => ({
  getRunDetail: vi.fn(async () => ({ steps: [] })),
}));
vi.mock('../services/app-variables.js', () => ({ applyAppVariables: vi.fn() }));
vi.mock('../services/ops/alerts.js', () => ({ raiseOpsAlert: vi.fn() }));
const laufRuecknehmenMock = vi.fn();
const laufAenderungenMock = vi.fn();
vi.mock('../services/records/lauf-ruecknahme.js', () => ({
  laufRuecknehmen: laufRuecknehmenMock,
  laufAenderungen: laufAenderungenMock,
}));

const { createApp } = await import('../app.js');
const { SCOPE_ACTIONS_INVOKE, SCOPE_RECORDS_READ, resolveMcpClient } =
  await import('../mcp/client.js');
const { aktuellerDatenLauf } = await import('../services/records/daten-lauf.js');
const { signToken } = await import('../middleware/auth.js');

// ── The app: a page with buttons, a fragment, seven actions ────────────────────────────────────
const APP = 5;
const graph = (steps: Array<Record<string, unknown>>, extra: Record<string, unknown> = {}) => ({
  nodes: [
    { type: 'start', id: 'start', position: { x: 0, y: 0 } },
    ...steps.map((s, i) => ({ ...s, id: `n${i}`, position: { x: 0, y: i + 1 } })),
  ],
  edges: [],
  ...extra,
});
const vertrag = { params: [{ key: 're_nr', type: 'text', required: true }] };
const schreibe = { type: 'upsert_record', collection: 'rechnungen', recordKey: 'x', data: {} };
const AKTIONEN: Array<{ id: number; name: string; config: Record<string, unknown> }> = [
  {
    id: 11,
    name: 'Bezahlt setzen',
    config: graph(
      [
        {
          type: 'upsert_record',
          collection: 'rechnungen',
          recordKey: '${params.re_nr}',
          data: { st: 'B' },
        },
      ],
      vertrag
    ),
  },
  {
    id: 12,
    name: 'Stornieren',
    config: graph(
      [
        {
          type: 'upsert_record',
          collection: 'rechnungen',
          recordKey: '${params.re_nr}',
          data: { st: 'S' },
        },
        { type: 'notify', level: 'info', title: 'Storniert' },
      ],
      vertrag
    ),
  },
  { id: 13, name: 'Archivieren', config: graph([schreibe]) },
  {
    id: 14,
    name: 'Formular speichern',
    config: graph([{ ...schreibe, data: { betrag: '${page.elements.formular.values.betrag}' } }]),
  },
  { id: 15, name: 'Nur für Admins', config: graph([schreibe], { minRole: 'admin' }) },
  { id: 16, name: 'kopf::los', config: graph([schreibe]) },
  { id: 17, name: 'Rechnung löschen', config: graph([schreibe]) },
  // Reads a parameter without declaring it in the contract (S-33).
  {
    id: 18,
    name: 'Notiz setzen',
    config: graph([{ ...schreibe, data: { notiz: '${params.text}' } }]),
  },
  // Pure data action, but a workflow listens for its completion (S-25).
  { id: 19, name: 'Mit Workflow', config: graph([schreibe]) },
];
const seite = { page_id: 1, slug: 'rechnungen', meta: { title: 'Rechnungen' }, data_source: null };
const knopf = (id: number, ref: string, actionId: number) => ({
  ...seite,
  id,
  element_type: 'button',
  ref_name: ref,
  sort_order: id,
  config: { label: ref, action: { type: 'run_action', actionId } },
});
const ELEMENTE = [
  {
    ...seite,
    id: 101,
    element_type: 'table',
    ref_name: 'liste',
    sort_order: 0,
    config: {
      options: {
        rowActions: [
          { label: 'Bezahlt', type: 'run_action', actionId: 11, params: { re_nr: '${row.re_nr}' } },
        ],
      },
    },
  },
  knopf(102, 'storno', 12),
  knopf(103, 'archiv', 13),
  {
    ...seite,
    id: 104,
    element_type: 'record-form',
    ref_name: 'formular',
    sort_order: 4,
    config: { submitActionId: 14 },
  },
  knopf(105, 'admin', 15),
  knopf(107, 'notiz', 18),
  knopf(108, 'wf', 19),
  {
    ...seite,
    id: 106,
    element_type: 'fragment',
    ref_name: 'kopf',
    sort_order: 6,
    config: { fragmentName: 'kopf' },
  },
];
const FRAGMENT = {
  name: 'kopf',
  config: {
    elements: [
      {
        element_type: 'button',
        ref_name: 'los',
        config: { label: 'Los', action: { type: 'run_action', _actionName: 'los' } },
        data_source: null,
      },
    ],
  },
};

let zugang: Record<string, unknown> | undefined;
let aiRunId: number | null = 88;
let eigenerLauf = true;
let offen = { eigene: 1, alle: 1 };
let abos: Array<{ event_pattern: string; filter_config: Record<string, unknown> }> = [];
const aiRunInserts: unknown[][] = [];
const aiRunSelects: unknown[][] = [];
const aiRunUpdates: unknown[][] = [];
const auditZeilen: string[] = [];

function datenbank(sql: string, params: unknown[] = []) {
  const antwort = (rows: unknown[]) => Promise.resolve({ rows, rowCount: rows.length });
  if (sql.includes('FROM app.mcp_client')) return antwort(zugang ? [zugang] : []);
  if (sql.includes('UPDATE app.mcp_client')) return antwort([]);
  if (sql.includes('INSERT INTO app.audit_log')) {
    auditZeilen.push(JSON.stringify(params));
    return antwort([]);
  }
  if (sql.includes('FROM app.application WHERE slug')) {
    return antwort(
      params[0] === 'elektro' ? [{ id: APP }] : params[0] === 'andere' ? [{ id: 6 }] : []
    );
  }
  if (sql.includes("key = 'AGENT_TOOLS_ENABLED'")) return antwort([{ value: 'true' }]);
  if (sql.includes('FROM app.application_page_element e')) return antwort(ELEMENTE);
  if (sql.includes('FROM app.application_fragment')) return antwort([FRAGMENT]);
  if (sql.includes('FROM app.application_action WHERE app_id')) {
    return antwort(
      AKTIONEN.map((a) => ({ ...a, description: null, is_active: true, config: a.config }))
    );
  }
  if (sql.includes('FROM app.workflow_subscription')) return antwort(abos);
  if (sql.includes('count(*) FILTER')) {
    return antwort([{ eigene: String(offen.eigene), alle: String(offen.alle) }]);
  }
  if (sql.includes('INSERT INTO app.ai_run')) {
    aiRunInserts.push(params);
    return aiRunId === null ? Promise.reject(new Error('kaputt')) : antwort([{ id: aiRunId }]);
  }
  if (sql.includes('UPDATE app.ai_run')) {
    aiRunUpdates.push(params);
    return antwort([]);
  }
  if (sql.includes('FROM app.ai_run')) {
    aiRunSelects.push([sql, ...params]);
    return antwort(eigenerLauf ? [{ '?column?': 1 }] : []);
  }
  return antwort([]);
}

const app = createApp();

function rpc(body: unknown) {
  return request(app)
    .post('/mcp')
    .set('Accept', 'application/json, text/event-stream')
    .set('Content-Type', 'application/json')
    .set('Authorization', 'Bearer geheim')
    .send(body as object);
}
async function rufe(name: string, args: Record<string, unknown>) {
  const res = await rpc({
    jsonrpc: '2.0',
    id: 1,
    method: 'tools/call',
    params: { name, arguments: args },
  });
  const result = res.body.result as { content: Array<{ text: string }>; isError?: boolean };
  return { text: result.content[0]!.text, isError: result.isError === true };
}
async function werkzeuge(): Promise<string[]> {
  const res = await rpc({ jsonrpc: '2.0', id: 1, method: 'tools/list' });
  return (res.body.result.tools as Array<{ name: string }>).map((t) => t.name);
}

/** What the engine found at run time; the data run has to reach it. */
let laufBeimAusfuehren: number | undefined;

beforeEach(() => {
  vi.clearAllMocks();
  queryMock.mockImplementation(datenbank);
  zugang = { id: 7, name: 'crm-team', scopes: [SCOPE_ACTIONS_INVOKE], app_ids: [APP] };
  aiRunId = 88;
  eigenerLauf = true;
  offen = { eigene: 1, alle: 1 };
  abos = [
    { event_pattern: 'action:completed', filter_config: { appId: APP, actionId: 19 } },
    // A subscription of another app does not match here.
    { event_pattern: 'action:*', filter_config: { appId: 99 } },
  ];
  aiRunInserts.length = 0;
  aiRunSelects.length = 0;
  aiRunUpdates.length = 0;
  auditZeilen.length = 0;
  laufBeimAusfuehren = undefined;
  runActionMock.mockImplementation(async () => {
    laufBeimAusfuehren = aktuellerDatenLauf();
    return { runId: 900, status: 'success', vars: {}, events: [], artifacts: [] };
  });
  laufAenderungenMock.mockResolvedValue({
    datensaetze: 1,
    tabellen: [{ collection: 'rechnungen', datensaetze: 1 }],
  });
  laufRuecknehmenMock.mockResolvedValue([
    { collection: 'rechnungen', recordKey: 'R-1', ergebnis: 'wiederherstellen' },
  ]);
});

const AKTIONS_WERKZEUGE = ['apps_list_actions', 'apps_rollback_run', 'apps_run_action'];

describe('Werkzeuge nur für Zugänge, die Aktionen dürfen', () => {
  it('mit actions:invoke und ausdrücklichen Apps stehen die drei Werkzeuge da', async () => {
    expect(await werkzeuge()).toEqual(expect.arrayContaining(AKTIONS_WERKZEUGE));
  });

  it('ohne den Scope fehlen sie', async () => {
    zugang = { id: 7, name: 'crm-team', scopes: [SCOPE_RECORDS_READ], app_ids: [APP] };
    const namen = await werkzeuge();
    for (const w of AKTIONS_WERKZEUGE) expect(namen).not.toContain(w);
  });

  it('mit dem Scope, aber für „alle Apps", fehlen sie ebenfalls', async () => {
    zugang = { id: 7, name: 'crm-team', scopes: [SCOPE_ACTIONS_INVOKE], app_ids: [] };
    const namen = await werkzeuge();
    for (const w of AKTIONS_WERKZEUGE) expect(namen).not.toContain(w);
  });

  it('der Hausschlüssel trägt actions:invoke nicht', async () => {
    const vorher = process.env['APPS_MCP_TOKEN'];
    const { config } = await import('../config.js');
    const alt = config.mcpToken;
    (config as { mcpToken: string | undefined }).mcpToken = 'haus'.repeat(10);
    try {
      const haus = await resolveMcpClient(`Bearer ${'haus'.repeat(10)}`);
      expect(haus?.name).toBe('suite-internal');
      expect(haus?.scopes).not.toContain(SCOPE_ACTIONS_INVOKE);
    } finally {
      (config as { mcpToken: string | undefined }).mcpToken = alt;
      if (vorher !== undefined) process.env['APPS_MCP_TOKEN'] = vorher;
    }
  });
});

describe('apps_list_actions — was eine Seite anbietet und sofort zurücknehmbar ist', () => {
  it('bietet reine Datenaktionen an, nennt den Rest unter onlyInUi, verschweigt Admin- und Seitenlose', async () => {
    const r = await rufe('apps_list_actions', { app: 'elektro' });
    expect(r.isError).toBe(false);
    const liste = JSON.parse(r.text) as {
      actions: Array<{ actionId: number; name: string; stufe?: string }>;
      onlyInUi: Array<{ name: string; grund: string }>;
    };
    expect(liste.actions.map((a) => a.name).sort()).toEqual([
      'Archivieren',
      'Bezahlt setzen',
      'kopf::los',
    ]);
    expect(liste.actions.every((a) => a.stufe === undefined)).toBe(true);
    const ui = Object.fromEntries(liste.onlyInUi.map((x) => [x.name, x.grund]));
    expect(ui['Stornieren']).toMatch(/a human's consent/);
    // The reason comes from the user assistant's catalog (services/assistant/aktionen.ts).
    expect(ui['Formular speichern']).toMatch(/values of the page/);
    expect(ui['Mit Workflow']).toMatch(/workflow/i);
    expect(ui['Notiz setzen']).toMatch(/without a contract/);
    expect(r.text).not.toContain('Nur für Admins');
    expect(r.text).not.toContain('Rechnung löschen');
    expect(auditZeilen.some((z) => z.includes('apps_list_actions'))).toBe(true);
  });

  it('eine App außerhalb der Positivliste ist für den Zugang zu', async () => {
    const r = await rufe('apps_list_actions', { app: 'andere' });
    expect(r.isError).toBe(true);
    expect(r.text).toMatch(/not released/);
  });

  it('S-31: eine App, die es nicht gibt, klingt für einen gelisteten Zugang genauso', async () => {
    const r = await rufe('apps_list_actions', { app: 'gibts-nicht' });
    expect(r.isError).toBe(true);
    expect(r.text).toMatch(/not released/);
    expect(r.text).not.toMatch(/Unknown/i);
  });
});

describe('apps_run_action — ein Lauf je Aufruf, der Zugang als Urheber', () => {
  it('führt die Aktion im Datenlauf aus, ohne Admin-Rechte, und meldet Lauf und Änderungen', async () => {
    const r = await rufe('apps_run_action', {
      app: 'elektro',
      actionId: 11,
      params: { re_nr: 'R-1' },
    });
    expect(r.isError).toBe(false);
    const out = JSON.parse(r.text) as Record<string, unknown>;
    expect(out).toMatchObject({ action: 'Bezahlt setzen', status: 'success', runId: 88 });
    expect(out['dataChanges']).toMatchObject({ datensaetze: 1 });

    // The run: kind mcp, originator name **and** identifier of the account, no wording.
    expect(aiRunInserts[0]).toEqual(expect.arrayContaining([APP, 'mcp:crm-team#7', 'mcp', '']));
    expect(laufBeimAusfuehren).toBe(88);
    const [, , opts] = runActionMock.mock.calls[0] as [
      number,
      number,
      { isAdmin: boolean; username: string; context: { params: Record<string, string> } },
    ];
    expect(opts.isAdmin).toBe(false);
    expect(opts.username).toBe('mcp:crm-team#7');
    expect(opts.context.params).toEqual({ re_nr: 'R-1' });
    expect(aiRunUpdates.length).toBe(1);
    expect(auditZeilen.some((z) => z.includes('mcp_write') && z.includes('Lauf 88'))).toBe(true);
  });

  it('löst nichts aus, was Zustimmung verlangt — auch nicht mit einer Kennung, die es gibt', async () => {
    const r = await rufe('apps_run_action', {
      app: 'elektro',
      actionId: 12,
      params: { re_nr: 'R-2' },
    });
    expect(r.isError).toBe(true);
    expect(runActionMock).not.toHaveBeenCalled();
    expect(aiRunInserts).toHaveLength(0);
  });

  it('löst weder Admin-Aktionen noch seitenlose noch seitenlesende aus', async () => {
    for (const actionId of [14, 15, 17]) {
      const r = await rufe('apps_run_action', { app: 'elektro', actionId });
      expect(r.isError, `Aktion ${actionId}`).toBe(true);
    }
    expect(runActionMock).not.toHaveBeenCalled();
  });

  it('prüft den Vertrag und schließt den Lauf als Fehler ab', async () => {
    const r = await rufe('apps_run_action', { app: 'elektro', actionId: 11, params: {} });
    expect(r.isError).toBe(true);
    expect(r.text).toMatch(/contract/);
    expect(runActionMock).not.toHaveBeenCalled();
    expect(aiRunUpdates[0]).toEqual(expect.arrayContaining(['error']));
  });

  it('ohne Lauf schreibt nichts', async () => {
    aiRunId = null;
    const r = await rufe('apps_run_action', {
      app: 'elektro',
      actionId: 11,
      params: { re_nr: 'R-1' },
    });
    expect(r.isError).toBe(true);
    expect(r.text).toMatch(/could not be created/);
    expect(runActionMock).not.toHaveBeenCalled();
  });
});

describe('Befunde des Security-Reviews (S-25 … S-34)', () => {
  it('S-25: eine Aktion mit Folge-Workflow ist nicht auslösbar — auch mit Kennung', async () => {
    const r = await rufe('apps_run_action', { app: 'elektro', actionId: 19 });
    expect(r.isError).toBe(true);
    expect(runActionMock).not.toHaveBeenCalled();
  });

  it('S-25: ein Abo ohne entscheidbaren Filter zählt als Treffer', async () => {
    abos = [{ event_pattern: '*', filter_config: { runId: 5 } }];
    const r = await rufe('apps_run_action', { app: 'elektro', actionId: 13 });
    expect(r.isError).toBe(true);
    expect(runActionMock).not.toHaveBeenCalled();
  });

  it('S-25: auch ein Abo auf den Fehlschlag zählt — den kann der Aufrufer herbeiführen', async () => {
    abos = [{ event_pattern: 'action:failed', filter_config: { appId: APP } }];
    const r = await rufe('apps_run_action', { app: 'elektro', actionId: 13 });
    expect(r.isError).toBe(true);
    expect(runActionMock).not.toHaveBeenCalled();
  });

  it('N-1: der Hausschlüssel gilt nicht über den Proxy und nicht, wenn er zu kurz ist', async () => {
    const { config } = await import('../config.js');
    const alt = config.mcpToken;
    const haus = 'h'.repeat(40);
    const liste = (token: string, proxy: boolean) => {
      const req = request(app)
        .post('/mcp')
        .set('Accept', 'application/json, text/event-stream')
        .set('Content-Type', 'application/json')
        .set('Authorization', `Bearer ${token}`);
      if (proxy) req.set('X-Forwarded-For', '203.0.113.9');
      return req.send({ jsonrpc: '2.0', id: 1, method: 'tools/list' });
    };
    zugang = undefined;
    try {
      (config as { mcpToken: string | undefined }).mcpToken = haus;
      expect((await liste(haus, false)).status).toBe(200);
      expect((await liste(haus, true)).status).toBe(401);
      (config as { mcpToken: string | undefined }).mcpToken = 'kurz';
      expect((await liste('kurz', false)).status).toBe(401);
    } finally {
      (config as { mcpToken: string | undefined }).mcpToken = alt;
    }
  });

  it('S-28: mehr als zwei gleichzeitige Läufe je Zugang werden abgewiesen, der Lauf geschlossen', async () => {
    offen = { eigene: 3, alle: 3 };
    const r = await rufe('apps_run_action', { app: 'elektro', actionId: 13 });
    expect(r.isError).toBe(true);
    expect(r.text).toMatch(/concurrent/);
    expect(runActionMock).not.toHaveBeenCalled();
    expect(aiRunUpdates[0]).toEqual(expect.arrayContaining(['rejected']));
  });

  it('S-28: auch über alle Zugänge zusammen gibt es eine Grenze', async () => {
    offen = { eigene: 1, alle: 5 };
    const r = await rufe('apps_run_action', { app: 'elektro', actionId: 13 });
    expect(r.isError).toBe(true);
    expect(runActionMock).not.toHaveBeenCalled();
  });

  it('S-30: das Ergebnis trägt weder Variablen noch Schritt-Ausgaben', async () => {
    runActionMock.mockResolvedValue({
      runId: 900,
      status: 'success',
      vars: { kunde: 'Anna Geheim' },
      events: [],
      artifacts: [],
    });
    const r = await rufe('apps_run_action', { app: 'elektro', actionId: 13 });
    expect(r.isError).toBe(false);
    expect(r.text).not.toContain('Anna Geheim');
    expect(JSON.parse(r.text)).not.toHaveProperty('vars');
  });

  it('S-33: ohne Vertrag keine Parameter', async () => {
    const r = await rufe('apps_run_action', {
      app: 'elektro',
      actionId: 13,
      params: { TODAY: '1999-01-01' },
    });
    expect(r.isError).toBe(true);
    expect(r.text).toMatch(/no parameter contract/);
    expect(runActionMock).not.toHaveBeenCalled();
    const ohne = await rufe('apps_run_action', {
      app: 'elektro',
      actionId: 18,
      params: { text: 'x' },
    });
    expect(ohne.isError).toBe(true);
  });

  it('S-34: der abgewiesene Versuch steht im Protokoll, der Lauf kennt die Parameter-Schlüssel', async () => {
    await rufe('apps_run_action', { app: 'elektro', actionId: 17 });
    const abgewiesen = auditZeilen
      .map((z) => (JSON.parse(z) as unknown[])[6])
      .map((a) => JSON.parse(String(a ?? '{}')) as Record<string, unknown>)
      .find((a) => a['abgewiesen']);
    expect(abgewiesen).toMatchObject({ abgewiesen: 'not offered', clientId: 7 });
    await rufe('apps_run_action', { app: 'elektro', actionId: 11, params: { re_nr: 'R-1' } });
    const update = JSON.stringify(aiRunUpdates.at(-1));
    expect(update).toContain('re_nr');
    expect(update).not.toContain('R-1');
  });
});

describe('apps_rollback_run — nur der eigene Lauf', () => {
  it('nimmt den eigenen Lauf zurück und sucht ihn mit Urheber, App und Art', async () => {
    const r = await rufe('apps_rollback_run', { app: 'elektro', runId: 88 });
    expect(r.isError).toBe(false);
    expect(JSON.parse(r.text)).toMatchObject({ runId: 88, rolledBack: 1, preview: false });
    expect(laufRuecknehmenMock).toHaveBeenCalledWith(88, {
      ausfuehren: true,
      username: 'mcp:crm-team#7',
      appId: APP,
    });
    const [sql, ...werte] = aiRunSelects[0] as [string, ...unknown[]];
    expect(sql).toMatch(/kind = 'mcp'/);
    expect(werte).toEqual([88, APP, 'mcp:crm-team#7']);
  });

  it('die Vorschau ändert nichts', async () => {
    const r = await rufe('apps_rollback_run', { app: 'elektro', runId: 88, preview: true });
    expect(JSON.parse(r.text)).toMatchObject({ wouldRollBack: 1, preview: true });
    expect(laufRuecknehmenMock).toHaveBeenCalledWith(
      88,
      expect.objectContaining({ ausfuehren: false, appId: APP })
    );
  });

  it('ein fremder Lauf antwortet wie ein fehlender', async () => {
    eigenerLauf = false;
    const r = await rufe('apps_rollback_run', { app: 'elektro', runId: 99 });
    expect(r.isError).toBe(true);
    expect(r.text).toMatch(/not found/);
    expect(laufRuecknehmenMock).not.toHaveBeenCalled();
  });
});

describe('Verwaltung — Schreibrecht nur mit ausdrücklichen Apps, Rücknahme durch den Betreiber', () => {
  const admin = signToken({
    userId: 1,
    username: 'chefin',
    displayName: 'chefin',
    domain: 'morfira',
    roles: ['admin'],
    isAdmin: true,
    isSuperAdmin: false,
  });

  it('lehnt actions:invoke für „alle Apps" beim Anlegen ab', async () => {
    const res = await request(app)
      .post('/api/admin/mcp-clients')
      .set('Authorization', `Bearer ${admin}`)
      .send({ name: 'crm', scopes: ['actions:invoke'], appIds: [] });
    expect(res.status).toBe(400);
  });

  it('lehnt es auch beim Ändern ab, gemessen am Stand danach', async () => {
    queryMock.mockImplementation((sql: string, params: unknown[] = []) =>
      sql.includes('FROM app.mcp_client WHERE id')
        ? Promise.resolve({
            rows: [
              {
                id: 7,
                name: 'crm',
                scopes: [],
                app_ids: [],
                is_active: true,
                expires_at: null,
                last_used_at: null,
                created_at: new Date(),
                revoked_at: null,
              },
            ],
            rowCount: 1,
          })
        : datenbank(sql, params)
    );
    const res = await request(app)
      .put('/api/admin/mcp-clients/7')
      .set('Authorization', `Bearer ${admin}`)
      .send({ scopes: ['actions:invoke'] });
    expect(res.status).toBe(400);
    expect(JSON.stringify(res.body)).toMatch(/explicitly chosen apps/);
    expect(res.body.messageKey).toBe('serverErrors.mcpClientsRollen.actionsNeedApps');
  });

  it('der Admin darf den Lauf eines Zugangs zurücknehmen', async () => {
    const res = await request(app)
      .post('/api/admin/ai-runs/88/data-rollback')
      .set('Authorization', `Bearer ${admin}`)
      .send({});
    expect(res.status).toBe(200);
    const [sql, ...werte] = aiRunSelects[0] as [string, ...unknown[]];
    expect(sql).toMatch(/username = \$2 OR kind = 'mcp'/);
    expect(werte).toEqual([88, 'chefin']);
    expect(laufRuecknehmenMock).toHaveBeenCalledWith(88, { ausfuehren: true, username: 'chefin' });
  });
});

describe('Eingang von außen', () => {
  it('der Frontend-nginx reicht /mcp ans Backend weiter — sonst antwortet der SPA-Fallback mit 405', async () => {
    const { readFileSync } = await import('node:fs');
    const { fileURLToPath } = await import('node:url');
    const conf = readFileSync(
      fileURLToPath(new URL('../../../frontend/nginx.conf', import.meta.url)),
      'utf8'
    );
    const block = /location = \/mcp \{([^}]*)\}/.exec(conf)?.[1] ?? '';
    expect(block).toMatch(/proxy_pass http:\/\/backend:3001;/);
    expect(block).toMatch(/X-Forwarded-For/);
  });
});
