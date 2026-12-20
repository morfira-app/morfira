import { describe, it, expect, vi, beforeEach } from 'vitest';

/**
 * Guard for ADR 0181: **The check point of the AI quota** in `llm-client.ts`.
 *
 * What is tested is the facade itself with a mirrored provider and a mocked database. The mock
 * answers the rule query like the real one (`WHERE` over scope and reference, from the check's
 * parameters) — this shows **which** rules the check demands for a call. That the SQL itself does
 * the same is proven on a real PostgreSQL (ADR 0181, guard).
 *
 *  - An exhausted enforcing rule blocks before the call: no provider call, no row.
 *  - `enforce = false` never blocks; the strictest rule wins; user rules do not apply to global
 *    admins; `unbekannt` has no user rule.
 *  - Warning and exhaustion are reported once per rule and day.
 *  - The day follows `ai.usage.timezone`; a bare offset falls back to the default.
 *  - The check happens before **every** agent step; in the middle of a run the build agent ends
 *    cleanly.
 *  - The connection test counts but is never blocked.
 */

const queryMock = vi.fn();
vi.mock('../db/pool.js', () => ({
  pool: { query: queryMock, connect: vi.fn(), on: vi.fn() },
  queryReadOnly: vi.fn(),
  checkDbConnection: vi.fn().mockResolvedValue(true),
}));
const alarmMock = vi.fn();
vi.mock('../services/ops/alerts.js', () => ({ raiseOpsAlert: alarmMock }));

const { registerLlmProvider } = await import('../services/ai/providers/registry.js');
const { createChatMessage, createChatStream, createMessage, probeLlmConnection } =
  await import('../services/ai/llm-client.js');
const { runWithCostBearer } = await import('../services/ai/cost-bearer.js');
const { withAiBudgetNotice } = await import('../services/ai/ai-budget.js');
const { runAgent } = await import('../services/ai/agent.js');
const { AppError } = await import('../middleware/error-handler.js');
type LlmAgentTurn = import('../services/ai/providers/types.js').LlmAgentTurn;

// ── Mirrored provider: counts how often it is really asked ─────────────────────────────
let anbieterAufrufe = 0;
let agentTurns: LlmAgentTurn[] = [];
registerLlmProvider(
  'spiegel',
  () => ({
    isConfigured: () => true,
    createAgentMessage: async () => {
      anbieterAufrufe += 1;
      return (
        agentTurns.shift() ?? {
          text: 'fertig',
          toolCalls: [],
          raw: {},
          usage: { inputTokens: 5, outputTokens: 1 },
        }
      );
    },
    createChatMessage: async () => {
      anbieterAufrufe += 1;
      return { text: 'ok', usage: { inputTokens: 11, outputTokens: 3 } };
    },
    createChatStream: async (_p, onDelta) => {
      anbieterAufrufe += 1;
      onDelta('ok');
      return { text: 'ok', usage: { inputTokens: 11, outputTokens: 3 } };
    },
  }),
  { needsBaseUrl: false, canListModels: false }
);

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

// ── The rules as the database holds them ─────────────────────────────────────────────────────
interface Regel {
  id: number;
  scope: 'instance' | 'app' | 'user' | 'function';
  scope_ref: string | null;
  limit_tokens: number;
  limit_cost?: number | null;
  currency?: string | null;
  warn_percent?: number;
  enforce: boolean;
  active?: boolean;
  /** Today's consumption of this rule (the sum that the SQL forms). */
  used_tokens: number;
  used_cost?: number;
  last_alert_state?: 'warning' | 'exhausted' | null;
  last_alert_day?: string | null;
}
let regeln: Regel[] = [];
let heute = '2026-09-25';
let zeitzoneEinstellung: string | null = null;
let pruefungScheitert = false;

/** The parameters of each rule query: `[zeitzone, app, nutzer, art, kostenträger]` (ADR 0183). */
function pruefungen(): unknown[][] {
  return queryMock.mock.calls
    .filter(([sql]) => typeof sql === 'string' && sql.includes('FROM app.ai_budget b'))
    .map(([, p]) => p as unknown[]);
}
function verbrauchsZeilen(): unknown[][] {
  return queryMock.mock.calls
    .filter(([sql]) => typeof sql === 'string' && sql.includes('INSERT INTO app.ai_usage'))
    .map(([, p]) => p as unknown[]);
}

function datenbank(sql: string, params: unknown[] = []) {
  if (sql.includes('FROM app.ai_budget b')) {
    if (pruefungScheitert) return Promise.reject(new Error('connection terminated'));
    const [, app, nutzer, art] = params;
    const rows = regeln
      .filter((r) => r.active !== false)
      .filter(
        (r) =>
          r.scope === 'instance' ||
          (r.scope === 'app' && r.scope_ref === app) ||
          (r.scope === 'user' && r.scope_ref === nutzer) ||
          (r.scope === 'function' && r.scope_ref === art)
      )
      .map((r) => ({
        limit_cost: null,
        currency: null,
        warn_percent: 80,
        active: true,
        note: null,
        last_alert_state: null,
        last_alert_day: null,
        used_cost: 0,
        today: heute,
        ...r,
      }));
    return Promise.resolve({ rows, rowCount: rows.length });
  }
  if (sql.includes('UPDATE app.ai_budget')) {
    // The debouncing as in SQL: only if this or a higher state has not yet occurred today.
    const [id, zustand, tag] = params as [number, 'warning' | 'exhausted', string];
    const r = regeln.find((x) => x.id === id);
    const darf =
      r &&
      (r.last_alert_day !== tag ||
        !r.last_alert_state ||
        (r.last_alert_state === 'warning' && zustand === 'exhausted'));
    if (!r || !darf) return Promise.resolve({ rows: [], rowCount: 0 });
    r.last_alert_state = zustand;
    r.last_alert_day = tag;
    return Promise.resolve({ rows: [], rowCount: 1 });
  }
  if (sql.includes('instance_setting')) {
    const key = params[0];
    return Promise.resolve({
      rows:
        key === 'ai.usage.timezone' && zeitzoneEinstellung ? [{ value: zeitzoneEinstellung }] : [],
      rowCount: 0,
    });
  }
  if (sql.includes('INSERT INTO app.ai_usage')) return Promise.resolve({ rows: [], rowCount: 1 });
  if (sql.includes('llm_connection')) return Promise.resolve({ rows: [VERBINDUNG], rowCount: 1 });
  return Promise.resolve({ rows: [], rowCount: 0 });
}

beforeEach(() => {
  regeln = [];
  heute = '2026-09-25';
  zeitzoneEinstellung = null;
  pruefungScheitert = false;
  anbieterAufrufe = 0;
  agentTurns = [];
  alarmMock.mockReset();
  queryMock.mockReset().mockImplementation(datenbank);
});

const CHAT = { kind: 'chat' as const, appId: 5 };
const frage = { system: 's', messages: [{ role: 'user' as const, content: 'Frage' }] };
const alsNutzerin = <T>(fn: () => Promise<T>, globalAdmin = false) =>
  runWithCostBearer({ bearer: 'nutzerin', ...(globalAdmin ? { globalAdmin } : {}) }, fn);

async function fehlerVon(p: Promise<unknown>): Promise<InstanceType<typeof AppError>> {
  try {
    await p;
  } catch (err) {
    if (err instanceof AppError) return err;
    throw err;
  }
  throw new Error('kein Fehler');
}

describe('Die Prüfstelle sperrt vor dem Aufruf', () => {
  it('ohne Regel läuft der Aufruf und wird gezählt', async () => {
    await alsNutzerin(() => createChatMessage(frage, undefined, CHAT));
    expect(anbieterAufrufe).toBe(1);
    expect(verbrauchsZeilen()).toHaveLength(1);
    expect(pruefungen()).toHaveLength(1);
  });

  it('eine erschöpfte erzwingende Regel: 429, kein Anbieter-Aufruf, keine Verbrauchszeile', async () => {
    regeln = [
      {
        id: 1,
        scope: 'instance',
        scope_ref: null,
        limit_tokens: 1000,
        enforce: true,
        used_tokens: 1000,
      },
    ];
    const err = await fehlerVon(alsNutzerin(() => createChatMessage(frage, undefined, CHAT)));
    expect(err.statusCode).toBe(429);
    expect(err.code).toBe('AI_BUDGET_EXHAUSTED');
    // The message names scope and status.
    expect(err.message).toContain('the whole instance');
    expect(err.message).toMatch(/1[.,]000 of 1[.,]000 tokens/);
    expect(err.details).toEqual({
      budget: { scope: 'instance', scopeRef: null, usedTokens: 1000, limitTokens: 1000 },
    });
    expect(anbieterAufrufe).toBe(0);
    expect(verbrauchsZeilen()).toHaveLength(0);
  });

  it('auch der Strom sperrt, bevor ein Zeichen fließt', async () => {
    regeln = [
      {
        id: 1,
        scope: 'function',
        scope_ref: 'chat',
        limit_tokens: 10,
        enforce: true,
        used_tokens: 12,
      },
    ];
    const deltas: string[] = [];
    const err = await fehlerVon(
      alsNutzerin(() => createChatStream(frage, (d) => deltas.push(d), undefined, CHAT))
    );
    expect(err.code).toBe('AI_BUDGET_EXHAUSTED');
    expect(deltas).toEqual([]);
    expect(anbieterAufrufe).toBe(0);
  });

  it('eine Kostengrenze sperrt wie eine Token-Grenze', async () => {
    regeln = [
      {
        id: 1,
        scope: 'instance',
        scope_ref: null,
        limit_tokens: 1_000_000,
        limit_cost: 2,
        currency: 'USD',
        enforce: true,
        used_tokens: 10,
        used_cost: 2.5,
      },
    ];
    const err = await fehlerVon(alsNutzerin(() => createChatMessage(frage, undefined, CHAT)));
    expect(err.code).toBe('AI_BUDGET_EXHAUSTED');
    expect(err.message).toContain('USD');
  });

  it('`enforce = false` sperrt nie — auch nicht weit über 100 %', async () => {
    regeln = [
      {
        id: 1,
        scope: 'instance',
        scope_ref: null,
        limit_tokens: 100,
        enforce: false,
        used_tokens: 5000,
      },
    ];
    const { notice } = await withAiBudgetNotice(() =>
      alsNutzerin(() => createChatMessage(frage, undefined, CHAT))
    );
    expect(anbieterAufrufe).toBe(1);
    expect(notice).toEqual({ state: 'exhausted', percent: 5000, scope: 'instance' });
  });

  it('scheitert die Prüfung an der Datenbank, scheitert der Aufruf — nie still durchgewinkt', async () => {
    pruefungScheitert = true;
    await expect(alsNutzerin(() => createChatMessage(frage, undefined, CHAT))).rejects.toThrow(
      'connection terminated'
    );
    expect(anbieterAufrufe).toBe(0);
  });
});

describe('Welche Regel greift', () => {
  it('die strengste gewinnt: eine erschöpfte Funktionsregel sperrt neben einer halb vollen Instanz', async () => {
    regeln = [
      {
        id: 1,
        scope: 'instance',
        scope_ref: null,
        limit_tokens: 1000,
        enforce: true,
        used_tokens: 500,
      },
      {
        id: 2,
        scope: 'function',
        scope_ref: 'chat',
        limit_tokens: 100,
        enforce: true,
        used_tokens: 150,
      },
    ];
    const err = await fehlerVon(alsNutzerin(() => createChatMessage(frage, undefined, CHAT)));
    expect(err.message).toContain('function "chat"');
  });

  it('eine Regel für eine andere Art oder App greift nicht', async () => {
    regeln = [
      {
        id: 1,
        scope: 'function',
        scope_ref: 'builder',
        limit_tokens: 1,
        enforce: true,
        used_tokens: 9,
      },
      { id: 2, scope: 'app', scope_ref: '6', limit_tokens: 1, enforce: true, used_tokens: 9 },
    ];
    await alsNutzerin(() => createChatMessage(frage, undefined, CHAT));
    expect(anbieterAufrufe).toBe(1);
    // The fifth parameter is the cost bearer for per-cost-bearer function rules (ADR 0183).
    expect(pruefungen()[0]).toEqual(['Europe/Berlin', '5', 'nutzerin', 'chat', 'nutzerin']);
  });

  it('der Hinweis nennt die am weitesten ausgeschöpfte Regel, abgerundet', async () => {
    regeln = [
      {
        id: 1,
        scope: 'instance',
        scope_ref: null,
        limit_tokens: 1000,
        enforce: true,
        used_tokens: 819,
      },
      { id: 2, scope: 'app', scope_ref: '5', limit_tokens: 1000, enforce: true, used_tokens: 857 },
    ];
    const { notice } = await withAiBudgetNotice(() =>
      alsNutzerin(() => createChatMessage(frage, undefined, CHAT))
    );
    expect(notice).toEqual({ state: 'warning', percent: 85, scope: 'app' });
  });

  it('unter der Warnschwelle gibt es keinen Hinweis', async () => {
    regeln = [
      {
        id: 1,
        scope: 'instance',
        scope_ref: null,
        limit_tokens: 1000,
        enforce: true,
        used_tokens: 799,
      },
    ];
    const { notice } = await withAiBudgetNotice(() =>
      alsNutzerin(() => createChatMessage(frage, undefined, CHAT))
    );
    expect(notice).toBeUndefined();
    expect(alarmMock).not.toHaveBeenCalled();
  });

  it('eine Nutzer-Regel gilt nicht für globale Admins — die Instanz-Regel schon (E3)', async () => {
    regeln = [
      {
        id: 1,
        scope: 'user',
        scope_ref: 'nutzerin',
        limit_tokens: 10,
        enforce: true,
        used_tokens: 50,
      },
    ];
    // As a user: blocked.
    expect(
      (await fehlerVon(alsNutzerin(() => createChatMessage(frage, undefined, CHAT)))).code
    ).toBe('AI_BUDGET_EXHAUSTED');
    // As a global admin of the same name: free — it is counted anyway.
    await alsNutzerin(() => createChatMessage(frage, undefined, CHAT), true);
    expect(anbieterAufrufe).toBe(1);
    expect(verbrauchsZeilen()).toHaveLength(1);
    // The instance rule also applies to the admin.
    regeln = [
      {
        id: 2,
        scope: 'instance',
        scope_ref: null,
        limit_tokens: 10,
        enforce: true,
        used_tokens: 50,
      },
    ];
    expect(
      (await fehlerVon(alsNutzerin(() => createChatMessage(frage, undefined, CHAT), true))).code
    ).toBe('AI_BUDGET_EXHAUSTED');
  });

  it('eine Aktion unter dem Namen des Admins erbt die Ausnahme, ein Systemträger nie', async () => {
    regeln = [
      {
        id: 1,
        scope: 'user',
        scope_ref: 'nutzerin',
        limit_tokens: 10,
        enforce: true,
        used_tokens: 50,
      },
      {
        id: 2,
        scope: 'user',
        scope_ref: 'webhook',
        limit_tokens: 10,
        enforce: true,
        used_tokens: 50,
      },
    ];
    await alsNutzerin(
      () =>
        runWithCostBearer({ bearer: 'nutzerin', appId: 5, actionId: 9 }, () =>
          createChatMessage(frage, undefined, { kind: 'step' })
        ),
      true
    );
    expect(anbieterAufrufe).toBe(1);
    const err = await fehlerVon(
      alsNutzerin(
        () =>
          runWithCostBearer({ bearer: 'webhook', appId: 5 }, () =>
            createChatMessage(frage, undefined, { kind: 'step' })
          ),
        true
      )
    );
    expect(err.code).toBe('AI_BUDGET_EXHAUSTED');
  });

  it('ohne Kostenträger (`unbekannt`) greift keine Nutzer-Regel', async () => {
    regeln = [
      {
        id: 1,
        scope: 'user',
        scope_ref: 'unbekannt',
        limit_tokens: 1,
        enforce: true,
        used_tokens: 9,
      },
    ];
    await createChatMessage(frage, undefined, { kind: 'chat' });
    expect(anbieterAufrufe).toBe(1);
    expect(pruefungen()[0]?.[2]).toBeNull();
  });
});

describe('Alarm: einmal je Regel, Zustand und Tag', () => {
  it('die Warnung meldet sich einmal, die Erschöpfung noch einmal, der nächste Tag von vorn', async () => {
    regeln = [
      {
        id: 7,
        scope: 'instance',
        scope_ref: null,
        limit_tokens: 1000,
        enforce: false,
        used_tokens: 850,
      },
    ];
    await alsNutzerin(() => createChatMessage(frage, undefined, CHAT));
    await alsNutzerin(() => createChatMessage(frage, undefined, CHAT));
    expect(alarmMock).toHaveBeenCalledTimes(1);
    expect(alarmMock.mock.calls[0]?.[0]).toMatchObject({ key: 'ai-budget:7' });
    expect(String(alarmMock.mock.calls[0]?.[0].message)).toContain('85 % des heutigen Kontingents');

    regeln[0]!.used_tokens = 1200;
    await alsNutzerin(() => createChatMessage(frage, undefined, CHAT));
    await alsNutzerin(() => createChatMessage(frage, undefined, CHAT));
    expect(alarmMock).toHaveBeenCalledTimes(2);
    expect(String(alarmMock.mock.calls[1]?.[0].message)).toContain('sperrt nicht');

    heute = '2026-09-26';
    await alsNutzerin(() => createChatMessage(frage, undefined, CHAT));
    expect(alarmMock).toHaveBeenCalledTimes(3);
  });

  it('die Sperre meldet sich, bevor sie abweist', async () => {
    regeln = [
      {
        id: 3,
        scope: 'instance',
        scope_ref: null,
        limit_tokens: 10,
        enforce: true,
        used_tokens: 10,
      },
    ];
    await fehlerVon(alsNutzerin(() => createChatMessage(frage, undefined, CHAT)));
    expect(alarmMock).toHaveBeenCalledTimes(1);
    expect(String(alarmMock.mock.calls[0]?.[0].message)).toContain('abgewiesen');
  });
});

describe('Der Tag folgt der Instanz-Zeitzone', () => {
  it('die eingestellte Zone reist als Parameter in die Tagesgrenze', async () => {
    zeitzoneEinstellung = 'America/New_York';
    await alsNutzerin(() => createChatMessage(frage, undefined, CHAT));
    expect(pruefungen()[0]?.[0]).toBe('America/New_York');
    const sql = String(
      queryMock.mock.calls.find(([s]) => String(s).includes('FROM app.ai_budget b'))?.[0]
    );
    expect(sql).toContain(`date_trunc('day', now() AT TIME ZONE $1) AT TIME ZONE $1`);
  });

  it('ein nackter Versatz fällt auf Europe/Berlin zurück — PostgreSQL läse ihn spiegelverkehrt', async () => {
    zeitzoneEinstellung = '+03:00';
    await alsNutzerin(() => createChatMessage(frage, undefined, CHAT));
    expect(pruefungen()[0]?.[0]).toBe('Europe/Berlin');
  });
});

describe('Vor jedem Agent-Schritt', () => {
  const werkzeugZug: LlmAgentTurn = {
    text: '',
    toolCalls: [{ id: 't1', name: 'gibt_es_nicht', input: {} }],
    raw: {},
    usage: { inputTokens: 5, outputTokens: 1 },
  };

  it('jeder Schritt wird geprüft', async () => {
    agentTurns = [werkzeugZug, { text: 'fertig', toolCalls: [], raw: {} }];
    await alsNutzerin(
      () => runAgent([{ role: 'user', content: 'Bau' }], { appId: 5, username: 'nutzerin' }),
      true
    );
    expect(anbieterAufrufe).toBe(2);
    expect(pruefungen().map((p) => p[3])).toEqual(['builder', 'builder']);
  });

  it('erschöpft mitten im Lauf: der Bau-Agent endet sauber mit Grund und Stand', async () => {
    agentTurns = [werkzeugZug, { text: 'fertig', toolCalls: [], raw: {} }];
    // First free, exhausted after the first step.
    queryMock.mockImplementation((sql: string, params?: unknown[]) => {
      if (sql.includes('FROM app.ai_budget b') && anbieterAufrufe >= 1) {
        regeln = [
          {
            id: 1,
            scope: 'function',
            scope_ref: 'builder',
            limit_tokens: 5,
            enforce: true,
            used_tokens: 6,
          },
        ];
      }
      return datenbank(sql, params);
    });
    const r = await alsNutzerin(
      () => runAgent([{ role: 'user', content: 'Bau' }], { appId: 5, username: 'nutzerin' }),
      true
    );
    expect(r.stopReason).toBe('budget_exhausted');
    expect(r.iterations).toBe(1);
    expect(r.toolCalls).toHaveLength(1);
    expect(r.reply).toContain('AI quota is used up');
    expect(r.reply).toContain('AI quota for function "builder"');
    expect(anbieterAufrufe).toBe(1);
  });

  it('erschöpft vor dem ersten Schritt: die Sperre ist die Antwort', async () => {
    regeln = [
      {
        id: 1,
        scope: 'function',
        scope_ref: 'builder',
        limit_tokens: 5,
        enforce: true,
        used_tokens: 6,
      },
    ];
    const err = await fehlerVon(
      alsNutzerin(
        () => runAgent([{ role: 'user', content: 'Bau' }], { appId: 5, username: 'nutzerin' }),
        true
      )
    );
    expect(err.code).toBe('AI_BUDGET_EXHAUSTED');
    expect(anbieterAufrufe).toBe(0);
  });

  it('eine Warn-Regel für den Bau-Agenten (Empfehlung E3) lässt den Lauf zu Ende laufen', async () => {
    regeln = [
      {
        id: 1,
        scope: 'function',
        scope_ref: 'builder',
        limit_tokens: 5,
        enforce: false,
        used_tokens: 60,
      },
    ];
    agentTurns = [werkzeugZug, { text: 'fertig', toolCalls: [], raw: {} }];
    const r = await alsNutzerin(
      () => runAgent([{ role: 'user', content: 'Bau' }], { appId: 5, username: 'nutzerin' }),
      true
    );
    expect(r.stopReason).toBeUndefined();
    expect(anbieterAufrufe).toBe(2);
  });

  it('ein einzelner Agent-Aufruf prüft wie jeder andere', async () => {
    regeln = [
      {
        id: 1,
        scope: 'function',
        scope_ref: 'skill',
        limit_tokens: 5,
        enforce: true,
        used_tokens: 6,
      },
    ];
    const err = await fehlerVon(
      alsNutzerin(() =>
        createMessage({ system: 's', tools: [], messages: [] }, 'agent', {
          kind: 'skill',
          appId: 5,
        })
      )
    );
    expect(err.code).toBe('AI_BUDGET_EXHAUSTED');
  });
});

describe('Der Verbindungstest', () => {
  it('wird gezählt, aber nie gesperrt — sonst stellte ein Admin blind auf ein anderes Modell um', async () => {
    regeln = [
      { id: 1, scope: 'instance', scope_ref: null, limit_tokens: 1, enforce: true, used_tokens: 9 },
    ];
    const conn = {
      id: 1,
      appId: null,
      name: 'Spiegel',
      slug: 'spiegel',
      provider: 'spiegel',
      config: { defaultModel: 'modell-x' },
      secretRef: null,
      isActive: true,
    } as unknown as Parameters<typeof probeLlmConnection>[0];
    const r = await alsNutzerin(() => probeLlmConnection(conn), true);
    expect(r.reply).toBe('ok');
    expect(pruefungen()).toHaveLength(0);
    expect(verbrauchsZeilen()).toHaveLength(1);
    expect(verbrauchsZeilen()[0]?.[2]).toBe('probe');
  });
});
