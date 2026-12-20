import { describe, it, expect, vi, beforeEach } from 'vitest';
import request from 'supertest';

/**
 * ADR 0253 — the user assistant runs the actions of its pages, and the route checks what it did
 * not check before.
 *
 *  - **Route:** whoever is not a global admin triggers only actions that a page of the app offers
 *    (also through a fragment); the parameter contract applies to every caller, the remaining
 *    page parameters travel along.
 *  - **Assistant:** tools only with write permission; what is offered is what the pages offer and the
 *    role allows; whatever reads the page's values stays with the button. Every question is an AI run —
 *    without it nothing writes. Anything requiring confirmation only with the human's code.
 *  - **Undo:** only the own run in this app, only with write permission.
 *
 * The database is mocked; answers are given by SQL fragments.
 */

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
const auditMock = vi.fn();
vi.mock('../services/audit-service.js', () => ({ audit: auditMock }));
const laufRuecknehmenMock = vi.fn();
const laufAenderungenMock = vi.fn();
vi.mock('../services/records/lauf-ruecknahme.js', () => ({
  laufRuecknehmen: laufRuecknehmenMock,
  laufAenderungen: laufAenderungenMock,
}));

const { registerLlmProvider } = await import('../services/ai/providers/registry.js');
const { createApp } = await import('../app.js');
const { signToken } = await import('../middleware/auth.js');
const { aktionsVerweise } = await import('../services/actions/seiten-aktionen.js');
const { aktuellerDatenLauf } = await import('../services/records/daten-lauf.js');
type LlmAgentTurn = import('../services/ai/providers/types.js').LlmAgentTurn;

// ── The provider: plays back prepared turns and remembers every request ─────────────────────────
let agentTurns: LlmAgentTurn[] = [];
let anfragen: Array<{ system: string; tools: Array<{ name: string }>; messages: unknown[] }> = [];
registerLlmProvider(
  'spiegel',
  () => ({
    isConfigured: () => true,
    createAgentMessage: async (p: unknown) => {
      anfragen.push(JSON.parse(JSON.stringify(p)) as (typeof anfragen)[number]);
      return (
        agentTurns.shift() ?? {
          text: 'fertig',
          toolCalls: [],
          raw: { role: 'assistant', content: 'fertig' },
          usage: { inputTokens: 5, outputTokens: 1 },
        }
      );
    },
    createChatMessage: async () => ({ text: 'ok', usage: { inputTokens: 1, outputTokens: 1 } }),
    createChatStream: async (_p, onDelta) => {
      onDelta('ok');
      return { text: 'ok' };
    },
  }),
  { needsBaseUrl: false, canListModels: false }
);
const werkzeug = (name: string, input: unknown): LlmAgentTurn => ({
  text: '',
  toolCalls: [{ id: `t-${name}`, name, input }],
  raw: { role: 'assistant', content: '' },
  usage: { inputTokens: 10, outputTokens: 2 },
});

// ── The app: one page with buttons, one fragment, six actions ──────────────────────────────────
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
  {
    id: 13,
    name: 'Archivieren',
    config: graph([{ type: 'upsert_record', collection: 'rechnungen', recordKey: 'x', data: {} }]),
  },
  {
    id: 14,
    name: 'Formular speichern',
    config: graph([
      {
        type: 'upsert_record',
        collection: 'rechnungen',
        recordKey: 'x',
        data: { betrag: '${page.elements.formular.values.betrag}' },
      },
    ]),
  },
  {
    id: 15,
    name: 'Nur für Admins',
    config: graph([{ type: 'upsert_record', collection: 'rechnungen', recordKey: 'x', data: {} }], {
      minRole: 'admin',
    }),
  },
  {
    id: 16,
    name: 'kopf::los',
    config: graph([{ type: 'upsert_record', collection: 'rechnungen', recordKey: 'x', data: {} }]),
  },
];
const seite = { page_id: 1, slug: 'rechnungen', meta: { title: 'Rechnungen' }, data_source: null };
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
  {
    ...seite,
    id: 102,
    element_type: 'button',
    ref_name: 'storno',
    sort_order: 1,
    config: { label: 'Stornieren', action: { type: 'run_action', actionId: 12 } },
  },
  {
    ...seite,
    id: 103,
    element_type: 'record-form',
    ref_name: 'formular',
    sort_order: 2,
    config: { submitActionId: 14 },
  },
  {
    ...seite,
    id: 104,
    element_type: 'button',
    ref_name: 'admin',
    sort_order: 3,
    config: { label: 'Admin', action: { type: 'run_action', actionId: 15 } },
  },
  {
    ...seite,
    id: 105,
    element_type: 'fragment',
    ref_name: 'kopf',
    sort_order: 4,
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
const VERBINDUNG = {
  id: 1,
  app_id: null,
  name: 'Spiegel',
  slug: 'spiegel',
  provider: 'spiegel',
  config: { defaultModel: 'modell-x' },
  secret_ref: null,
  is_active: true,
};

let rolle: string | null = 'editor';
let aiRunId: number | null = 88;
let eigenerLauf = true;

function datenbank(sql: string, params: unknown[] = []) {
  const antwort = (rows: unknown[]) => Promise.resolve({ rows, rowCount: rows.length });
  if (sql.includes('llm_connection')) {
    const slug = params[0];
    return antwort(typeof slug === 'string' && slug !== 'spiegel' ? [] : [VERBINDUNG]);
  }
  if (sql.includes('application_user_role')) {
    const minRole = sql.includes('min_role')
      ? ((AKTIONEN.find((a) => a.id === params[2])?.config['minRole'] as string | undefined) ??
        null)
      : null;
    return antwort([{ total: '1', role: rolle, min_role: minRole }]);
  }
  if (sql.includes('FROM app.application_page_element e')) return antwort(ELEMENTE);
  if (sql.includes('FROM app.application_fragment')) return antwort([FRAGMENT]);
  if (sql.includes('SELECT config FROM app.application_action WHERE id')) {
    return antwort(AKTIONEN.filter((a) => a.id === params[0]).map((a) => ({ config: a.config })));
  }
  if (sql.includes('FROM app.application_action WHERE app_id')) {
    return antwort(
      AKTIONEN.map((a) => ({ ...a, description: null, is_active: true, config: a.config }))
    );
  }
  if (sql.includes('INSERT INTO app.ai_run')) {
    return aiRunId === null ? Promise.reject(new Error('kaputt')) : antwort([{ id: aiRunId }]);
  }
  if (sql.includes('FROM app.ai_run')) return antwort(eigenerLauf ? [{ '?column?': 1 }] : []);
  if (sql.includes('INSERT INTO app.ai_conversation')) return antwort([{ id: 9 }]);
  return antwort([]);
}

const app = createApp();
const token = (username: string, isAdmin = false) =>
  signToken({
    userId: 1,
    username,
    displayName: username,
    domain: 'morfira',
    roles: ['user'],
    isAdmin,
    isSuperAdmin: false,
  });

/** What the engine found at the run — the data run must reach it. */
let laufBeimAusfuehren: number | undefined;

beforeEach(() => {
  vi.clearAllMocks();
  queryMock.mockImplementation(datenbank);
  rolle = 'editor';
  aiRunId = 88;
  eigenerLauf = true;
  agentTurns = [];
  anfragen = [];
  laufBeimAusfuehren = undefined;
  runActionMock.mockImplementation(async () => {
    laufBeimAusfuehren = aktuellerDatenLauf();
    return { runId: 900, status: 'success', vars: {}, events: [], artifacts: [] };
  });
  laufAenderungenMock.mockResolvedValue(null);
  laufRuecknehmenMock.mockResolvedValue([]);
});

describe('aktionsVerweise — jede Stelle, an der ein Element eine Aktion nennt', () => {
  it('findet Knopf, Zeilen- und Kopfaktionen, Speichern, Anhängen und die Formular-Felder', () => {
    const ids = (c: unknown) => aktionsVerweise(c).map((f) => f.actionId);
    expect(ids({ action: { type: 'run_action', actionId: 1 } })).toEqual([1]);
    expect(
      ids({
        options: {
          rowActions: [{ actionId: 2 }, { type: 'navigate', url: '/x' }],
          headerActions: [{ actionId: 3 }],
          editing: { saveActionId: 4, addRow: { actionId: 5 } },
        },
      })
    ).toEqual([2, 3, 4, 5]);
    expect(
      ids({ submitActionId: 6, saveActionId: 7, uploadActionId: 8, harvestActionId: 9 })
    ).toEqual([6, 7, 8, 9]);
  });

  it('übergeht Namen, Texte und Unsinn', () => {
    expect(
      aktionsVerweise({
        action: { _actionName: 'x', actionId: '3' },
        transactionId: 4,
        saveActionId: 0,
        submitActionId: -1,
      })
    ).toEqual([]);
  });
});

describe('Route POST /actions/:id/run — der Knopf ist die Berechtigung', () => {
  const lauf = (id: number, params: Record<string, string>, isAdmin = false) =>
    request(app)
      .post(`/api/apps/${APP}/actions/${id}/run`)
      .set('Authorization', `Bearer ${token(isAdmin ? 'chefin' : 'bernd', isAdmin)}`)
      .send({ params });

  it('weist eine Aktion ab, die keine Seite anbietet', async () => {
    const res = await lauf(13, {});
    expect(res.status).toBe(403);
    expect(res.body.message).toContain('not offered on any page');
    expect(res.body.messageKey).toBe('serverErrors.seitenAktionen.notTriggerable');
    expect(runActionMock).not.toHaveBeenCalled();
  });

  it('lässt eine angebotene Aktion laufen — Seiten-Parameter reisen mit', async () => {
    const res = await lauf(11, { re_nr: 'R-1', kunde: 'K7' });
    expect(res.status).toBe(200);
    expect(runActionMock).toHaveBeenCalledTimes(1);
    const [, , opts] = runActionMock.mock.calls[0]!;
    expect(opts.context.params).toMatchObject({ re_nr: 'R-1', kunde: 'K7' });
  });

  it('zählt eine Aktion, die ein Fragment über ihren Namen bindet', async () => {
    expect((await lauf(16, {})).status).toBe(200);
  });

  it('prüft den Vertrag für jeden Aufrufer', async () => {
    const res = await lauf(11, { kunde: 'K7' });
    expect(res.status).toBe(400);
    expect(JSON.stringify(res.body)).toContain('parameter \\"re_nr\\" is required');
    expect((await lauf(11, {}, true)).status).toBe(400);
    expect(runActionMock).not.toHaveBeenCalled();
  });

  it('der globale Admin testet auch Aktionen, die noch auf keiner Seite stehen', async () => {
    expect((await lauf(13, {}, true)).status).toBe(200);
  });
});

describe('Anwender-Assistent — die Aktionen seiner Seiten', () => {
  const frage = (
    messages: Array<{ role: 'user' | 'assistant'; content: string }>,
    body: Record<string, unknown> = {}
  ) =>
    request(app)
      .post(`/api/apps/${APP}/assistant/chat`)
      .set('Authorization', `Bearer ${token('bernd')}`)
      .send({ messages, ...body });
  const ein = (text: string) => [{ role: 'user' as const, content: text }];
  const werkzeugErgebnis = (i: number) =>
    JSON.stringify((anfragen[i]?.messages ?? []).at(-1) ?? null);

  it('bietet einem Bearbeiter, was die Seiten anbieten und die Rolle erlaubt', async () => {
    agentTurns = [werkzeug('list_actions', {})];
    const res = await frage(ein('Was kannst du für mich tun?'));
    expect(res.status).toBe(200);
    expect(anfragen[0]!.tools.map((t) => t.name)).toEqual(
      expect.arrayContaining(['list_actions', 'run_action'])
    );
    expect(anfragen[0]!.system).toContain('You can change things ONLY through "run_action"');
    expect(anfragen[0]!.system).not.toContain('You can ONLY read');
    const liste = JSON.parse(JSON.parse(werkzeugErgebnis(1)).toolResults[0].content as string) as {
      actions: Array<{ actionId: number; stufe: string; angeboten: string[] }>;
      onlyOnPage: Array<{ name: string }>;
    };
    expect(liste.actions.map((a) => a.actionId).sort()).toEqual([11, 12, 16]);
    expect(liste.actions.find((a) => a.actionId === 11)).toMatchObject({
      stufe: 'immediate',
      angeboten: ['page "Rechnungen", button "Bezahlt" (sets re_nr=${row.re_nr})'],
    });
    expect(liste.actions.find((a) => a.actionId === 12)!.stufe).toBe('after consent');
    // Reads values of the form — operable only through the button.
    expect(liste.onlyOnPage.map((a) => a.name)).toEqual(['Formular speichern']);
  });

  it('ein Betrachter bekommt keine Aktions-Werkzeuge und den lesenden Prompt', async () => {
    rolle = 'viewer';
    agentTurns = [werkzeug('run_action', { actionId: 11, params: { re_nr: 'R-1' } })];
    await frage(ein('Setz R-1 auf bezahlt.'));
    expect(anfragen[0]!.tools.map((t) => t.name)).not.toContain('run_action');
    expect(anfragen[0]!.system).toContain('You can ONLY read');
    expect(werkzeugErgebnis(1)).toContain("Unknown tool 'run_action'");
    expect(runActionMock).not.toHaveBeenCalled();
  });

  it('führt eine reine Datenaktion sofort aus — im Lauf, mit den Rechten des Fragenden', async () => {
    laufAenderungenMock.mockResolvedValue({
      datensaetze: 1,
      tabellen: [{ collection: 'rechnungen', datensaetze: 1 }],
    });
    agentTurns = [werkzeug('run_action', { actionId: 11, params: { re_nr: 'R-1' } })];
    const res = await frage(ein('Setz R-1 auf bezahlt.'), { params: { kunde: 'K7' } });
    expect(res.status).toBe(200);
    expect(runActionMock).toHaveBeenCalledTimes(1);
    const [appId, actionId, opts] = runActionMock.mock.calls[0]!;
    expect([appId, actionId, opts.isAdmin, opts.username]).toEqual([APP, 11, false, 'bernd']);
    // Only what the assistant passes — not the parameters of the page the user is on.
    expect(opts.context.params).toEqual({ re_nr: 'R-1' });
    expect(laufBeimAusfuehren).toBe(88);
    expect(res.body.data).toMatchObject({
      runId: 88,
      dataChanges: { datensaetze: 1 },
      calls: [{ name: 'run_action', action: 'Bezahlt setzen', status: 'success' }],
    });
    const faden = queryMock.mock.calls.find(([sql]) =>
      String(sql).includes('INSERT INTO app.ai_conversation')
    )!;
    expect(String(faden[1]![3])).toContain('"lauf":{"runId":88');
    expect(auditMock).toHaveBeenCalledWith(
      expect.objectContaining({ action: 'run', objectId: 11, runId: 88, username: 'bernd' })
    );
  });

  it('eine Aktion mit Benachrichtigung läuft erst mit dem Code des Menschen', async () => {
    agentTurns = [werkzeug('run_action', { actionId: 12, params: { re_nr: 'R-2' } })];
    const erste = await frage(ein('Storniere R-2.'));
    expect(runActionMock).not.toHaveBeenCalled();
    const bitte = /AUSFÜHREN ([0-9A-F]{6})/.exec(erste.body.data.reply as string);
    expect(bitte).not.toBeNull();
    expect(erste.body.data.calls[0]).toMatchObject({ confirmationRequired: true });

    agentTurns = [werkzeug('run_action', { actionId: 12, params: { re_nr: 'R-2' } })];
    await frage([
      { role: 'user', content: 'Storniere R-2.' },
      { role: 'assistant', content: erste.body.data.reply as string },
      { role: 'user', content: `AUSFÜHREN ${bitte![1]}` },
    ]);
    expect(runActionMock).toHaveBeenCalledTimes(1);
  });

  it('eine Aktion, die keine Seite anbietet, gibt es für ihn nicht', async () => {
    agentTurns = [werkzeug('run_action', { actionId: 13, params: {} })];
    await frage(ein('Archiviere alles.'));
    expect(werkzeugErgebnis(1)).toContain('action-not-offered');
    agentTurns = [werkzeug('run_action', { actionId: 15, params: {} })];
    await frage(ein('Mach das Admin-Ding.'));
    expect(runActionMock).not.toHaveBeenCalled();
  });

  it('ohne Lauf-Protokoll schreibt nichts', async () => {
    aiRunId = null;
    agentTurns = [werkzeug('run_action', { actionId: 11, params: { re_nr: 'R-1' } })];
    await frage(ein('Setz R-1 auf bezahlt.'));
    expect(werkzeugErgebnis(1)).toContain('inside a logged assistant run');
    expect(runActionMock).not.toHaveBeenCalled();
  });

  it('die Liste der Ansichten meldet, wie viele Aktionen er ausführen kann', async () => {
    const r = (u: string) =>
      request(app)
        .get(`/api/apps/${APP}/assistant/views`)
        .set('Authorization', `Bearer ${token(u)}`);
    expect((await r('bernd')).body.meta.actions).toBe(3);
    rolle = 'viewer';
    expect((await r('bernd')).body.meta.actions).toBe(0);
  });
});

describe('Rücknahme eines Assistenten-Laufs durch den Anwender', () => {
  const pfad = `/api/apps/${APP}/assistant/runs/88/data-rollback`;
  const auth = { Authorization: `Bearer ${token('bernd')}` };

  it('Vorschau und Ausführen für den eigenen Lauf in dieser App', async () => {
    expect((await request(app).get(pfad).set(auth)).status).toBe(200);
    expect(laufRuecknehmenMock).toHaveBeenLastCalledWith(88, {
      ausfuehren: false,
      username: 'bernd',
      // Only the records of this app (review MCP S-25).
      appId: APP,
    });
    expect((await request(app).post(pfad).set(auth).send({})).status).toBe(200);
    expect(laufRuecknehmenMock).toHaveBeenLastCalledWith(88, {
      ausfuehren: true,
      username: 'bernd',
      // Only the records of this app (review MCP S-25).
      appId: APP,
    });
    const pruefung = queryMock.mock.calls.find(([sql]) => String(sql).includes('FROM app.ai_run'))!;
    expect(String(pruefung[0])).toMatch(/app_id = \$2 AND username = \$3 AND kind = 'assistant'/);
    expect(pruefung[1]).toEqual([88, APP, 'bernd']);
  });

  it('ein fremder Lauf antwortet wie ein nicht vorhandener', async () => {
    eigenerLauf = false;
    expect((await request(app).post(pfad).set(auth).send({})).status).toBe(404);
    expect(laufRuecknehmenMock).not.toHaveBeenCalled();
  });

  it('zurücknehmen ist schreiben — ein Betrachter darf es nicht', async () => {
    rolle = 'viewer';
    expect((await request(app).post(pfad).set(auth).send({})).status).toBe(403);
    expect(laufRuecknehmenMock).not.toHaveBeenCalled();
  });
});
