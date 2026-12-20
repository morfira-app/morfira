import { describe, it, expect, vi, beforeEach } from 'vitest';
import request from 'supertest';
import { readFileSync } from 'node:fs';
import { resolve } from 'node:path';

/**
 * Guard for ADR 0183: **the user assistant's daily budget is a rule of the AI quota**
 * — a function rule `assistant` that applies **per
 * cost bearer**, checked at the one check point in `llm-client.ts`, counted in `ai_usage`.
 *
 *  - Per cost bearer: user A exhausted ⇒ A blocked, B not; other kinds not affected; applies
 *    to global admins too (like the old budget).
 *  - The assistant blocks through the shared check point (real route), no longer through its own
 *    counter in the audit log: one message, one check per model call, no double check.
 *  - If it blocks in the middle of the question, the question ends with a message and record instead of an error.
 *  - The administration shows per rule the most exhausted bearer and reports the superseded
 *    setting instead of silently skipping it.
 *  - Migration 156 rewrites `assistant.daily_turns` into a rule.
 *
 * The database is mocked; the mock answers the rule query like the real one — from a list
 * of usage rows, filtered by scope and (for `per_bearer`) by the cost bearer that the
 * check passes as a parameter. That the SQL itself does the same is demonstrated on a real PostgreSQL 16
 * (ADR 0183, guard).
 */

const queryMock = vi.fn();
vi.mock('../db/pool.js', () => ({
  pool: { query: queryMock, connect: vi.fn(), on: vi.fn() },
  queryReadOnly: vi.fn().mockResolvedValue({ rows: [], rowCount: 0 }),
  checkDbConnection: vi.fn().mockResolvedValue(true),
}));
vi.mock('../services/ops/alerts.js', () => ({ raiseOpsAlert: vi.fn() }));

const { registerLlmProvider } = await import('../services/ai/providers/registry.js');
const { createMessage } = await import('../services/ai/llm-client.js');
const { runWithCostBearer } = await import('../services/ai/cost-bearer.js');
const { listAiBudgets, createAiBudget } = await import('../services/ai/ai-budget.js');
const { assistantUsage } = await import('../services/assistant/usage.js');
const { createAiBudgetSchema } = await import('@morfira/zod-schemas');
const { createApp } = await import('../app.js');
const { signToken } = await import('../middleware/auth.js');
type LlmAgentTurn = import('../services/ai/providers/types.js').LlmAgentTurn;

// ── Gespiegelter Anbieter ──────────────────────────────────────────────────────────────────────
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
          raw: { role: 'assistant', content: 'fertig' },
          usage: { inputTokens: 5, outputTokens: 1 },
        }
      );
    },
    createChatMessage: async () => {
      anbieterAufrufe += 1;
      return { text: 'ok', usage: { inputTokens: 5, outputTokens: 1 } };
    },
    createChatStream: async (_p, onDelta) => {
      anbieterAufrufe += 1;
      onDelta('ok');
      return { text: 'ok' };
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

// ── The database: rules and today's usage ─────────────────────────────────────────────────────
interface Regel {
  id: number;
  scope: 'instance' | 'app' | 'user' | 'function';
  scope_ref: string | null;
  per_bearer: boolean;
  limit_tokens: number;
  enforce: boolean;
  active?: boolean;
}
interface Verbrauch {
  bearer: string;
  kind: string;
  app_id: number | null;
  tokens: number;
}
const APP = 5;
let regeln: Regel[] = [];
let verbrauch: Verbrauch[] = [];
let alteEinstellung: string | null = null;
/** After this many checks the usage counts as exhausted (for “in the middle of the question”). */
let erschoepftAbPruefung: number | null = null;

const ASSISTENT_JE_TRAEGER: Regel = {
  id: 7,
  scope: 'function',
  scope_ref: 'assistant',
  per_bearer: true,
  limit_tokens: 1000,
  enforce: true,
};

/** Which usage rows belong to the rule — like `passt()` in the SQL. */
function gehoert(r: Regel, u: Verbrauch, traeger?: string | null): boolean {
  switch (r.scope) {
    case 'instance':
      return true;
    case 'app':
      return String(u.app_id) === r.scope_ref;
    case 'user':
      return u.bearer === r.scope_ref;
    case 'function':
      return (
        u.kind === r.scope_ref && (!r.per_bearer || traeger === undefined || u.bearer === traeger)
      );
  }
}

function regelZeile(r: Regel, traeger: string | null, used: number) {
  return {
    limit_cost: null,
    currency: null,
    warn_percent: 80,
    active: true,
    note: null,
    last_alert_state: null,
    last_alert_day: null,
    used_cost: 0,
    today: '2026-09-25',
    ...r,
    traeger: r.per_bearer ? traeger : null,
    used_tokens: used,
  };
}

function regelAbfrage(params: unknown[]) {
  // The administration (only the time zone as a parameter): one row per rule per cost bearer.
  if (params.length === 1) {
    const rows = regeln.flatMap((r) => {
      if (!r.per_bearer) {
        return [regelZeile(r, null, sum(verbrauch.filter((u) => gehoert(r, u))))];
      }
      const traeger = [...new Set(verbrauch.filter((u) => gehoert(r, u)).map((u) => u.bearer))];
      if (traeger.length === 0) return [regelZeile(r, null, 0)];
      return traeger.map((b) => regelZeile(r, b, sum(verbrauch.filter((u) => gehoert(r, u, b)))));
    });
    return { rows, rowCount: rows.length };
  }
  // The check: `[zeitzone, app, nutzer-regel, art, kostenträger]`.
  const [, app, nutzer, art, traeger] = params as [
    string,
    string | null,
    string | null,
    string,
    string,
  ];
  const rows = regeln
    .filter((r) => r.active !== false)
    .filter(
      (r) =>
        r.scope === 'instance' ||
        (r.scope === 'app' && r.scope_ref === app) ||
        (r.scope === 'user' && r.scope_ref === nutzer) ||
        (r.scope === 'function' && r.scope_ref === art)
    )
    .map((r) => {
      const used = sum(verbrauch.filter((u) => gehoert(r, u, traeger)));
      const nr = pruefungen().length;
      const erschoepft = erschoepftAbPruefung !== null && nr >= erschoepftAbPruefung;
      return regelZeile(r, traeger, erschoepft ? r.limit_tokens : used);
    });
  return { rows, rowCount: rows.length };
}

const sum = (us: Verbrauch[]) => us.reduce((n, u) => n + u.tokens, 0);

function datenbank(sql: string, params: unknown[] = []) {
  if (sql.includes('FROM app.ai_budget b')) return Promise.resolve(regelAbfrage(params));
  if (sql.includes('UPDATE app.ai_budget')) return Promise.resolve({ rows: [], rowCount: 1 });
  if (sql.includes('FROM app.instance_setting')) {
    const wert = params[0] === 'assistant.daily_turns' ? alteEinstellung : null;
    return Promise.resolve({ rows: wert === null ? [] : [{ value: wert }], rowCount: 1 });
  }
  if (sql.includes('INSERT INTO app.ai_budget')) {
    return Promise.resolve({ rows: [{ id: 99, per_bearer: params[2] }], rowCount: 1 });
  }
  if (sql.includes('llm_connection')) {
    const slug = params[0];
    const rows = typeof slug === 'string' && slug !== 'spiegel' ? [] : [VERBINDUNG];
    return Promise.resolve({ rows, rowCount: rows.length });
  }
  if (sql.includes('application_user_role')) {
    return Promise.resolve(
      /COUNT\(\*\)/.test(sql)
        ? { rows: [{ total: '1', role: 'viewer' }], rowCount: 1 }
        : { rows: [{ role: 'viewer' }], rowCount: 1 }
    );
  }
  if (sql.includes('INSERT INTO app.ai_conversation')) {
    return Promise.resolve({ rows: [{ id: 5 }], rowCount: 1 });
  }
  return Promise.resolve({ rows: [], rowCount: 0 });
}

function pruefungen(): unknown[][] {
  return queryMock.mock.calls
    .filter(([sql]) => typeof sql === 'string' && sql.includes('FROM app.ai_budget b'))
    .map(([, p]) => p as unknown[]);
}
function sqlAufrufe(teil: string): string[] {
  return queryMock.mock.calls
    .map(([sql]) => sql as unknown)
    .filter((sql): sql is string => typeof sql === 'string' && sql.includes(teil));
}
function assistentNachweise(): Array<Record<string, unknown>> {
  return queryMock.mock.calls
    .filter(
      ([sql, p]) =>
        typeof sql === 'string' &&
        sql.includes('INSERT INTO app.audit_log') &&
        (p as unknown[])[2] === 'assistant_query'
    )
    .map(([, p]) => {
      const after = (p as unknown[])[6];
      return (typeof after === 'string' ? JSON.parse(after) : after) as Record<string, unknown>;
    });
}

beforeEach(() => {
  regeln = [ASSISTENT_JE_TRAEGER];
  verbrauch = [];
  alteEinstellung = null;
  erschoepftAbPruefung = null;
  anbieterAufrufe = 0;
  agentTurns = [];
  queryMock.mockReset().mockImplementation(datenbank);
});

/** A model call of the assistant (or another kind) under a cost bearer. */
function aufruf(bearer: string, kind: 'assistant' | 'chat' = 'assistant', globalAdmin = false) {
  return runWithCostBearer({ bearer, ...(globalAdmin ? { globalAdmin } : {}) }, () =>
    createMessage(
      { system: 's', tools: [], messages: [{ role: 'user', text: 'Frage' }] },
      'agent',
      { appId: APP, kind }
    )
  );
}

// ── The rule per cost bearer ───────────────────────────────────────────────────────────────────
describe('Funktionsregel je Kostenträger (ADR 0183)', () => {
  beforeEach(() => {
    verbrauch = [
      { bearer: 'anna', kind: 'assistant', app_id: APP, tokens: 1000 },
      { bearer: 'bernd', kind: 'assistant', app_id: APP, tokens: 400 },
      { bearer: 'anna', kind: 'chat', app_id: APP, tokens: 50_000 },
    ];
  });

  it('Nutzerin A hat ihr Kontingent erschöpft ⇒ A gesperrt, ohne Modellaufruf', async () => {
    await expect(aufruf('anna')).rejects.toMatchObject({
      statusCode: 429,
      code: 'AI_BUDGET_EXHAUSTED',
    });
    expect(anbieterAufrufe).toBe(0);
  });

  it('Nutzer B ist nicht betroffen — der Verbrauch der anderen zählt nicht mit', async () => {
    await expect(aufruf('bernd')).resolves.toMatchObject({ text: 'fertig' });
    expect(anbieterAufrufe).toBe(1);
  });

  it('andere Arten desselben Nutzers sind nicht betroffen', async () => {
    await expect(aufruf('anna', 'chat')).resolves.toBeDefined();
  });

  it('gilt auch für globale Admins — wie das alte Tagesbudget (ADR 0102)', async () => {
    await expect(aufruf('anna', 'assistant', true)).rejects.toMatchObject({
      code: 'AI_BUDGET_EXHAUSTED',
    });
  });

  it('die Prüfung gibt den Kostenträger mit — auch einem globalen Admin, der keine Nutzer-Regel hat', async () => {
    await aufruf('bernd');
    await aufruf('anna', 'chat', true);
    const [nutzerin, admin] = pruefungen();
    expect(nutzerin).toEqual([expect.any(String), String(APP), 'bernd', 'assistant', 'bernd']);
    expect(admin).toEqual([expect.any(String), String(APP), null, 'chat', 'anna']);
  });

  it('ohne Kostenträger zählt der gemeinsame Topf „unbekannt"', async () => {
    await createMessage(
      { system: 's', tools: [], messages: [{ role: 'user', text: 'Frage' }] },
      'agent',
      { appId: APP, kind: 'assistant' }
    );
    expect(pruefungen()[0]?.[4]).toBe('unbekannt');
  });

  it('die Meldung spricht vom eigenen Kontingent für den Assistenten und nennt den Stand', async () => {
    const err = (await aufruf('anna').catch((e: unknown) => e)) as {
      message: string;
      messageKey?: string;
      details: { budget: Record<string, unknown> };
    };
    expect(err.message).toContain('Your quota for the assistant today is used up');
    expect(err.message).toMatch(/1[.,]000 of 1[.,]000 tokens/);
    expect(err.messageKey).toBe('serverErrors.aiBudget.assistantOwn');
    expect(err.details.budget).toMatchObject({
      scope: 'function',
      scopeRef: 'assistant',
      perBearer: true,
      usedTokens: 1000,
      limitTokens: 1000,
    });
  });

  it('eine Funktionsregel für alle zusammen bleibt eine Grenze für alle', async () => {
    regeln = [{ ...ASSISTENT_JE_TRAEGER, per_bearer: false, limit_tokens: 1400 }];
    await expect(aufruf('bernd')).rejects.toMatchObject({ code: 'AI_BUDGET_EXHAUSTED' });
  });

  it('das SQL grenzt nur die Regel je Kostenträger auf den Aufrufer ein und gruppiert nach ihm', async () => {
    await aufruf('bernd');
    const [sql] = sqlAufrufe('FROM app.ai_budget b');
    expect(sql).toMatch(
      /b\.scope = 'function' AND u\.kind = b\.scope_ref AND \(NOT b\.per_bearer OR u\.bearer = \$5\)/
    );
    expect(sql).toMatch(/GROUP BY b\.id, CASE WHEN b\.per_bearer THEN u\.bearer END/);
    // The costs per currency (ADR 0182) follow the same bearer.
    expect(sql).toMatch(/NOT r\.per_bearer OR u\.bearer = r\.traeger/);
  });
});

// ── The real entry point: the assistant's route ───────────────────────────────────────────────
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
const frage = (username: string, isAdmin = false) =>
  request(app)
    .post(`/api/apps/${APP}/assistant/chat`)
    .set('Authorization', `Bearer ${token(username, isAdmin)}`)
    .send({ messages: [{ role: 'user', content: 'Wie viele Posten sind offen?' }] });

describe('Der Assistent sperrt über die gemeinsame Prüfstelle (ADR 0183)', () => {
  beforeEach(() => {
    verbrauch = [{ bearer: 'anna', kind: 'assistant', app_id: APP, tokens: 1000 }];
  });

  it('erschöpft ⇒ 429 AI_BUDGET_EXHAUSTED mit einer Meldung, ohne Modellaufruf', async () => {
    const res = await frage('anna');
    expect(res.status).toBe(429);
    expect(res.body.code).toBe('AI_BUDGET_EXHAUSTED');
    expect(res.body.message).toContain('Your quota for the assistant today is used up');
    expect(res.body.details.budget).toMatchObject({ scopeRef: 'assistant', perBearer: true });
    expect(anbieterAufrufe).toBe(0);
    expect(pruefungen()).toHaveLength(1);
  });

  it('das eigene Zählwerk im Audit-Log ist weg: keine Turn-Summe, keine Einstellung gelesen', async () => {
    await frage('anna');
    await frage('bernd');
    expect(sqlAufrufe("(after->>'iterations')")).toHaveLength(0);
    expect(
      queryMock.mock.calls.filter(
        ([sql, p]) =>
          typeof sql === 'string' &&
          sql.includes('FROM app.instance_setting') &&
          (p as unknown[])[0] === 'assistant.daily_turns'
      )
    ).toHaveLength(0);
  });

  it('ein anderer Nutzer fragt weiter — eine Prüfung je Modellaufruf, keine zweite davor', async () => {
    agentTurns = [
      {
        text: '',
        toolCalls: [{ id: 't1', name: 'list_views', input: {} }],
        raw: { role: 'assistant', content: [] },
        usage: { inputTokens: 5, outputTokens: 1 },
      },
    ];
    const res = await frage('bernd');
    expect(res.status).toBe(200);
    expect(anbieterAufrufe).toBe(2);
    expect(pruefungen()).toHaveLength(2);
  });

  it('gilt für einen globalen Admin genauso wie bisher', async () => {
    const res = await frage('anna', true);
    expect(res.status).toBe(429);
  });

  it('sperrt es mitten in der Frage, endet sie mit Meldung — Nachweis und Belege bleiben', async () => {
    agentTurns = [
      {
        text: '',
        toolCalls: [{ id: 't1', name: 'list_views', input: {} }],
        raw: { role: 'assistant', content: [] },
        usage: { inputTokens: 5, outputTokens: 1 },
      },
    ];
    erschoepftAbPruefung = 2; // the first check lets it through, the second blocks
    const res = await frage('bernd');
    expect(res.status).toBe(200);
    expect(res.body.data.stopReason).toBe('budget_exhausted');
    expect(res.body.data.reply).toContain('Your quota for the assistant today is used up');
    expect(res.body.data.calls).toEqual([{ name: 'list_views', rows: 0 }]);
    expect(anbieterAufrufe).toBe(1);
    const [nachweis] = assistentNachweise();
    expect(nachweis).toMatchObject({ iterations: 1, toolCalls: 1 });
  });
});

// ── Verwaltung ─────────────────────────────────────────────────────────────────────────────────
describe('Verwaltung: Regel je Kostenträger und die abgelöste Einstellung (ADR 0183)', () => {
  it('zeigt je Regel den am weitesten ausgeschöpften Kostenträger — eine Zeile je Regel', async () => {
    verbrauch = [
      { bearer: 'anna', kind: 'assistant', app_id: APP, tokens: 300 },
      { bearer: 'bernd', kind: 'assistant', app_id: APP, tokens: 900 },
    ];
    regeln = [
      {
        id: 1,
        scope: 'instance',
        scope_ref: null,
        per_bearer: false,
        limit_tokens: 10_000,
        enforce: false,
      },
      ASSISTENT_JE_TRAEGER,
    ];
    const { rules, legacy } = await listAiBudgets();
    expect(rules.map((r) => r.id)).toEqual([1, 7]);
    expect(rules[0]).toMatchObject({ perBearer: false, bearer: null, usedTokens: 1200 });
    expect(rules[1]).toMatchObject({
      perBearer: true,
      bearer: 'bernd',
      usedTokens: 900,
      state: 'warning',
    });
    expect(legacy).toEqual([]);
  });

  it('heute ungenutzt: Stand 0 ohne Träger', async () => {
    const { rules } = await listAiBudgets();
    expect(rules).toHaveLength(1);
    expect(rules[0]).toMatchObject({ perBearer: true, bearer: null, usedTokens: 0, state: 'ok' });
  });

  it('meldet `assistant.daily_turns`, wenn es wieder gesetzt ist — statt es still zu übergehen', async () => {
    alteEinstellung = '50';
    const { legacy } = await listAiBudgets();
    expect(legacy).toEqual([{ key: 'assistant.daily_turns', value: '50' }]);
  });

  it('„je Kostenträger" gibt es nur für Funktionsregeln — im Schema und im Dienst', async () => {
    const ungueltig = createAiBudgetSchema.safeParse({
      scope: 'instance',
      perBearer: true,
      limitTokens: 1000,
    });
    expect(ungueltig.success).toBe(false);
    await expect(
      createAiBudget(
        {
          scope: 'user',
          scopeRef: 'anna',
          perBearer: true,
          limitTokens: 1000,
          warnPercent: 80,
          enforce: true,
          active: true,
        },
        'admin'
      )
    ).rejects.toMatchObject({ statusCode: 400 });
    expect(sqlAufrufe('INSERT INTO app.ai_budget')).toHaveLength(0);
  });

  it('legt eine Funktionsregel je Kostenträger an', async () => {
    await createAiBudget(
      {
        scope: 'function',
        scopeRef: 'assistant',
        perBearer: true,
        limitTokens: 1_000_000,
        warnPercent: 80,
        enforce: true,
        active: true,
      },
      'admin'
    );
    const insert = queryMock.mock.calls.find(
      ([sql]) => typeof sql === 'string' && sql.includes('INSERT INTO app.ai_budget')
    ) as [string, unknown[]];
    expect(insert[0]).toContain('per_bearer');
    expect(insert[1].slice(0, 4)).toEqual(['function', 'assistant', true, 1_000_000]);
  });
});

// ── The evaluation still reads the audit log ──────────────────────────────────────────────────
describe('Assistent-Auswertung unverändert (ADR 0102)', () => {
  it('liest Kennzahlen, Ansichten und offene Fragen aus dem Audit-Log — nicht aus ai_usage', async () => {
    await assistantUsage(APP, 30);
    const sqls = queryMock.mock.calls.map(([sql]) => String(sql));
    expect(sqls).toHaveLength(3);
    for (const sql of sqls) {
      expect(sql).toContain('FROM app.audit_log');
      expect(sql).not.toContain('ai_usage');
    }
  });
});

// ── Migration 156 ──────────────────────────────────────────────────────────────────────────────
describe('Migration 156: das alte Budget wird eine Regel', () => {
  const sql = readFileSync(
    resolve(import.meta.dirname, '../../../../db/migrations/156_assistent_budget_ueberfuehren.sql'),
    'utf8'
  ).replace(/--.*$/gm, '');

  it('„je Kostenträger" nur für Funktionsregeln, und es gehört zum Bereich (eindeutig)', () => {
    expect(sql).toMatch(/ADD COLUMN IF NOT EXISTS per_bearer BOOLEAN NOT NULL DEFAULT false/);
    expect(sql).toMatch(/CHECK \(NOT per_bearer OR scope = 'function'\)/);
    expect(sql).toMatch(
      /CREATE UNIQUE INDEX IF NOT EXISTS uq_ai_budget_scope\s+ON app\.ai_budget \(scope, COALESCE\(scope_ref, ''\), per_bearer\)/
    );
  });

  it('legt genau eine Regel an: Funktion assistant, je Kostenträger, 5 000 Tokens je Turn', () => {
    expect(sql.match(/INSERT INTO app\.ai_budget/g)).toHaveLength(1);
    expect(sql).toMatch(/SELECT 'function', 'assistant', true,/);
    expect(sql).toMatch(/ceil\(n \* 5000\)/);
  });

  it('nicht gesetzt (oder unlesbar) ⇒ Vorgabe 200 Turns; `0` ⇒ Regel inaktiv und nicht erzwingend', () => {
    expect(sql).toMatch(/WHEN roh IS NULL THEN 200::numeric/);
    expect(sql).toMatch(/ELSE 200::numeric/);
    // enforce and active both hang on “greater than 0” — the old limit enforced.
    expect(sql).toMatch(/80,\s+n > 0,\s+n > 0,/);
  });

  it('wiederholbar ohne Dublette, und die Einstellung wird danach nicht mehr gebraucht', () => {
    expect(sql).toMatch(
      /WHERE NOT EXISTS \(\s*SELECT 1 FROM app\.ai_budget\s+WHERE scope = 'function' AND scope_ref = 'assistant' AND per_bearer\s*\)/
    );
    expect(sql).toMatch(/DELETE FROM app\.instance_setting WHERE key = 'assistant\.daily_turns'/);
  });
});
