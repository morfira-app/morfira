import { describe, it, expect, vi, beforeEach } from 'vitest';
import request from 'supertest';
import { readFileSync } from 'node:fs';
import { resolve } from 'node:path';

/**
 * Guard for ADR 0182: **AI costs in an instance currency**.
 *
 *  - Cost origin at the counting point: provider costs win, otherwise the price list (model before
 *    the connection's fallback), otherwise none — marked per row; estimated tokens stay
 *    `estimated`; a failed price query does not lose the evidence.
 *  - Conversion into the instance currency with an exchange rate; without a rate the amount stays
 *    separate — never a silent 0 against a euro limit.
 *  - A euro limit blocks with `enforce` against the converted sum — via the facade and via the real
 *    route `/ai/chat`.
 *  - Recalculation: the preview changes nothing, the execution only rows without costs, audited.
 *  - All new routes for global admins only.
 *
 * Database mocked as in the other AI guards; the queries themselves (price selection, sums per
 * currency, recalculation, repeatability) are proven on a real PostgreSQL 16 (ADR 0182).
 */

const queryMock = vi.fn();
const clientQueryMock = vi.fn();
vi.mock('../db/pool.js', () => ({
  pool: {
    query: queryMock,
    connect: vi.fn(async () => ({ query: clientQueryMock, release: vi.fn() })),
    on: vi.fn(),
  },
  queryReadOnly: vi.fn().mockResolvedValue({ rows: [], rowCount: 0 }),
  checkDbConnection: vi.fn().mockResolvedValue(true),
}));
vi.mock('../services/ops/alerts.js', () => ({ raiseOpsAlert: vi.fn() }));

const { registerLlmProvider } = await import('../services/ai/providers/registry.js');
const { createChatMessage } = await import('../services/ai/llm-client.js');
const { runWithCostBearer } = await import('../services/ai/cost-bearer.js');
const { umrechnen } = await import('../services/ai/ai-cost.js');
const { AppError } = await import('../middleware/error-handler.js');
const { createApp } = await import('../app.js');
const { signToken } = await import('../middleware/auth.js');
type LlmChatResult = import('../services/ai/providers/types.js').LlmChatResult;

// ── Mirrored provider ────────────────────────────────────────────────────────────────────────
let anbieterAufrufe = 0;
let antwort: () => LlmChatResult = () => ({
  text: 'ok',
  usage: { inputTokens: 1000, outputTokens: 500 },
});
registerLlmProvider(
  'spiegel',
  () => ({
    isConfigured: () => true,
    createAgentMessage: async () => ({ text: 'x', toolCalls: [], raw: {} }),
    createChatMessage: async () => {
      anbieterAufrufe += 1;
      return antwort();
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

// ── The database, as the tests need it ────────────────────────────────────────────────────
interface Preis {
  id: number;
  connection_slug: string;
  model: string | null;
  input_per_million: number;
  output_per_million: number;
  currency: string;
}
interface Regel {
  id: number;
  scope: 'instance' | 'app' | 'user' | 'function';
  scope_ref: string | null;
  limit_tokens: number;
  limit_cost: number | null;
  currency: string | null;
  enforce: boolean;
  used_tokens: number;
  /** Today's costs exactly in the rule's currency (SQL). */
  used_cost: number;
  /** Today's costs per currency (SQL, only for a cost limit). */
  used_costs?: Record<string, number> | null;
}

let preise: Preis[] = [];
let kurse: Array<{ from_currency: string; to_currency: string; rate: number }> = [];
let einstellungen: Record<string, string> = {};
let regeln: Regel[] = [];
let preisAbfrageScheitert = false;
let nachberechnet = 0;

const antwortMit = (rows: unknown[] = [], rowCount = rows.length) =>
  Promise.resolve({ rows, rowCount });

function datenbank(sql: string, params: unknown[] = []) {
  if (sql.includes('FROM app.ai_budget b')) {
    return antwortMit(
      regeln.map((r) => ({
        warn_percent: 80,
        active: true,
        note: null,
        last_alert_state: 'exhausted',
        last_alert_day: '2026-09-25',
        today: '2026-09-25',
        ...r,
      }))
    );
  }
  if (sql.includes('UPDATE app.ai_budget')) return antwortMit([], 0);
  if (sql.includes('FROM app.ai_price') && sql.includes('WHERE connection_slug = $1')) {
    if (preisAbfrageScheitert) return Promise.reject(new Error('relation does not exist'));
    // Like the SQL: the model's price before the connection's fallback.
    const [slug, model] = params as [string, string | null];
    const genau = preise.find((p) => p.connection_slug === slug && p.model === model);
    const rueckfall = preise.find((p) => p.connection_slug === slug && p.model === null);
    const treffer = genau ?? rueckfall;
    return antwortMit(
      treffer ? [{ ...treffer, note: null, updated_at: null, updated_by: null }] : []
    );
  }
  if (sql.includes('FROM app.ai_exchange_rate')) {
    return antwortMit(kurse.map((k) => ({ ...k, updated_at: null, updated_by: null })));
  }
  if (sql.includes('instance_setting')) {
    const wert = einstellungen[String(params[0])];
    return antwortMit(wert === undefined ? [] : [{ value: wert }]);
  }
  if (sql.includes('UPDATE app.ai_usage u')) {
    return antwortMit(
      nachberechnet > 0 ? [{ currency: 'USD', row_count: String(nachberechnet), cost: '1.5' }] : []
    );
  }
  if (sql.includes('WITH k AS') && sql.includes('FROM g')) {
    return antwortMit([
      {
        slug: 'openrouter',
        model: 'anthropic/claude-sonnet-5',
        assumed: true,
        row_count: '9',
        calls: '76',
        input_tokens: '2022134',
        output_tokens: '22065',
        estimated: false,
        price_id: 3,
        price_model: 'anthropic/claude-sonnet-5',
        input_per_million: '3',
        output_per_million: '15',
        currency: 'USD',
        cost: '6.397377',
      },
      {
        slug: 'env',
        model: 'setup-a',
        assumed: false,
        row_count: '2',
        calls: '2',
        input_tokens: '100',
        output_tokens: '10',
        estimated: true,
        price_id: null,
        price_model: null,
        input_per_million: null,
        output_per_million: null,
        currency: null,
        cost: null,
      },
    ]);
  }
  if (sql.includes('INSERT INTO app.ai_usage')) return antwortMit([], 1);
  if (sql.includes('INSERT INTO app.ai_price')) {
    const [slug, model, ein, aus, currency] = params as [
      string,
      string | null,
      number,
      number,
      string,
    ];
    return antwortMit([
      {
        id: 7,
        connection_slug: slug,
        model,
        input_per_million: ein,
        output_per_million: aus,
        currency,
        note: null,
        updated_at: '2026-09-25T08:00:00Z',
        updated_by: 'verwalterin',
      },
    ]);
  }
  if (sql.includes('INSERT INTO app.ai_exchange_rate')) {
    const [von, nach, rate, by] = params as [string, string, number, string];
    return antwortMit([
      { from_currency: von, to_currency: nach, rate, updated_at: '2026-09-25', updated_by: by },
    ]);
  }
  if (/DELETE FROM app\.ai_price|DELETE FROM app\.ai_exchange_rate/.test(sql)) {
    return antwortMit([
      {
        id: 3,
        connection_slug: 'env',
        model: null,
        input_per_million: 0,
        output_per_million: 0,
        currency: 'EUR',
        from_currency: 'USD',
        to_currency: 'EUR',
        rate: 0.9,
      },
    ]);
  }
  if (sql.includes('llm_connection')) return antwortMit([VERBINDUNG]);
  if (sql.includes('application_user_role')) {
    return /COUNT\(\*\)/.test(sql)
      ? antwortMit([{ total: '1', role: 'editor' }])
      : antwortMit([{ role: 'editor' }]);
  }
  if (/INSERT INTO app\.ai_run\b/.test(sql)) return antwortMit([{ id: 77 }]);
  if (sql.includes('INSERT INTO app.ai_conversation')) return antwortMit([{ id: 5 }]);
  return antwortMit([], 0);
}

beforeEach(() => {
  preise = [];
  kurse = [];
  einstellungen = {};
  regeln = [];
  preisAbfrageScheitert = false;
  nachberechnet = 0;
  anbieterAufrufe = 0;
  antwort = () => ({ text: 'ok', usage: { inputTokens: 1000, outputTokens: 500 } });
  queryMock.mockReset().mockImplementation(datenbank);
  clientQueryMock.mockReset().mockResolvedValue({ rows: [], rowCount: 0 });
});

const abfragen = (teil: string) =>
  queryMock.mock.calls.filter(([sql]) => typeof sql === 'string' && sql.includes(teil));

/** The written consumption rows: costs, currency, origin, estimated. */
function zeilen() {
  return abfragen('INSERT INTO app.ai_usage').map(([, p]) => {
    const v = p as unknown[];
    return {
      model: v[6],
      connectionSlug: v[7],
      inputTokens: v[8],
      outputTokens: v[9],
      estimated: v[10],
      cost: v[11],
      currency: v[12],
      costSource: v[17],
    };
  });
}

const CHAT = { kind: 'chat' as const, appId: 5 };
const frage = { system: 's', messages: [{ role: 'user' as const, content: 'Frage' }] };
const alsNutzerin = <T>(fn: () => Promise<T>) => runWithCostBearer({ bearer: 'nutzerin' }, fn);

const app = createApp();
const token = (isAdmin: boolean) =>
  signToken({
    userId: 1,
    username: isAdmin ? 'verwalterin' : 'nutzerin',
    displayName: 'x',
    domain: 'morfira',
    roles: ['user'],
    isAdmin,
    isSuperAdmin: false,
  });
const admin = `Bearer ${token(true)}`;

// ── Cost origin ───────────────────────────────────────────────────────────────────────────────

describe('Kostenherkunft an der Zählstelle', () => {
  const PREIS_MODELL: Preis = {
    id: 1,
    connection_slug: 'spiegel',
    model: 'modell-x',
    input_per_million: 2,
    output_per_million: 8,
    currency: 'EUR',
  };
  const PREIS_RUECKFALL: Preis = {
    id: 2,
    connection_slug: 'spiegel',
    model: null,
    input_per_million: 10,
    output_per_million: 20,
    currency: 'USD',
  };

  it('gemeldete Anbieter-Kosten gewinnen — auch wenn ein Preis gepflegt ist', async () => {
    preise = [PREIS_MODELL];
    antwort = () => ({
      text: 'ok',
      usage: { inputTokens: 1000, outputTokens: 500, cost: 0.0042, currency: 'USD' },
    });
    await alsNutzerin(() => createChatMessage(frage, undefined, CHAT));
    expect(zeilen()).toEqual([
      expect.objectContaining({ cost: 0.0042, currency: 'USD', costSource: 'provider' }),
    ]);
  });

  it('ohne Meldung gilt der Preis des Modells: Tokens × Preis je 1 Mio.', async () => {
    preise = [PREIS_RUECKFALL, PREIS_MODELL];
    await alsNutzerin(() => createChatMessage(frage, undefined, CHAT));
    const [z] = zeilen();
    expect(z).toMatchObject({ currency: 'EUR', costSource: 'price_list', estimated: false });
    // 1000 × €2 + 500 × €8 per million = €0.006
    expect(z?.cost).toBeCloseTo(0.006, 10);
    expect(abfragen('FROM app.ai_price')[0]?.[1]).toEqual(['spiegel', 'modell-x']);
  });

  it('ohne Preis für das Modell greift der Rückfall der Verbindung', async () => {
    preise = [PREIS_RUECKFALL];
    await alsNutzerin(() => createChatMessage(frage, undefined, CHAT));
    const [z] = zeilen();
    expect(z).toMatchObject({ currency: 'USD', costSource: 'price_list' });
    expect(z?.cost).toBeCloseTo(0.02, 10);
  });

  it('ohne Meldung und ohne Preis: keine Kosten — „ohne Preis", nicht 0', async () => {
    await alsNutzerin(() => createChatMessage(frage, undefined, CHAT));
    expect(zeilen()).toEqual([
      expect.objectContaining({ cost: null, currency: null, costSource: 'none' }),
    ]);
  });

  it('ein lokales Modell mit Preis 0 kostet 0 — aus der Preisliste, nicht „ohne Preis"', async () => {
    preise = [{ ...PREIS_MODELL, input_per_million: 0, output_per_million: 0 }];
    await alsNutzerin(() => createChatMessage(frage, undefined, CHAT));
    expect(zeilen()).toEqual([expect.objectContaining({ cost: 0, costSource: 'price_list' })]);
  });

  it('geschätzte Tokens bleiben `estimated` — die Kosten sind so gut wie die Schätzung', async () => {
    preise = [PREIS_MODELL];
    antwort = () => ({ text: 'x'.repeat(400) });
    await alsNutzerin(() => createChatMessage(frage, undefined, CHAT));
    const [z] = zeilen();
    expect(z).toMatchObject({ estimated: true, costSource: 'price_list', outputTokens: 100 });
    expect(Number(z?.cost)).toBeGreaterThan(0);
  });

  it('scheitert die Preisabfrage, bleibt der Nachweis — ohne Kosten, nachberechenbar', async () => {
    preisAbfrageScheitert = true;
    const res = await alsNutzerin(() => createChatMessage(frage, undefined, CHAT));
    expect(res.text).toBe('ok');
    expect(zeilen()).toEqual([expect.objectContaining({ cost: null, costSource: 'none' })]);
  });
});

// ── Conversion in the view ──────────────────────────────────────────────────────────────────────

describe('Umrechnung in die Instanz-Währung (Sicht)', () => {
  /** The group queries return one row per currency and origin. */
  function gruppenMitKosten() {
    queryMock.mockImplementation((sql: string, params: unknown[] = []) => {
      if (sql.includes('FROM app.ai_usage u') && !sql.includes('generate_series')) {
        const zeile = (
          currency: string | null,
          source: string,
          cost: string | null,
          tokens: number
        ) => ({
          key: 'all',
          label: 'all',
          currency,
          cost_source: source,
          calls: '1',
          input_tokens: String(tokens),
          output_tokens: '0',
          estimated_tokens: null,
          cost,
          today_calls: '1',
          today_input: String(tokens),
          today_output: '0',
          today_cost: cost,
        });
        return antwortMit([
          zeile('USD', 'provider', '2', 600),
          zeile('EUR', 'price_list', '0.5', 300),
          zeile(null, 'none', null, 100),
        ]);
      }
      return datenbank(sql, params);
    });
  }
  const sicht = async () =>
    (await request(app).get('/api/admin/operations/ai-usage').set('Authorization', admin)).body
      .data;

  it('mit Kurs: Dollar werden in Euro umgerechnet und addiert', async () => {
    kurse = [{ from_currency: 'USD', to_currency: 'EUR', rate: 0.9 }];
    gruppenMitKosten();
    const d = await sicht();
    expect(d.currency).toBe('EUR');
    expect(d.total.converted.currency).toBe('EUR');
    expect(d.total.converted.amount).toBeCloseTo(2 * 0.9 + 0.5, 10);
    expect(d.total.converted.missing).toEqual([]);
    expect(d.missingRates).toEqual([]);
    // The stored amounts remain alongside, per currency.
    expect(d.total.costs).toEqual([
      { currency: 'USD', amount: 2 },
      { currency: 'EUR', amount: 0.5 },
    ]);
    expect(d.total.sourceTokens).toEqual({ provider: 600, price_list: 300, none: 100 });
  });

  it('ohne Kurs: der Dollar-Betrag bleibt getrennt und wird gemeldet — keine stille 0', async () => {
    gruppenMitKosten();
    const d = await sicht();
    expect(d.total.converted.amount).toBeCloseTo(0.5, 10);
    expect(d.total.converted.missing).toEqual([{ currency: 'USD', amount: 2 }]);
    expect(d.missingRates).toEqual(['USD']);
  });

  it('ein Kurs in eine andere Zielwährung gilt nicht', async () => {
    kurse = [{ from_currency: 'USD', to_currency: 'CHF', rate: 0.8 }];
    gruppenMitKosten();
    const d = await sicht();
    expect(d.missingRates).toEqual(['USD']);
  });

  it('die Instanz-Währung ist einstellbar — Euro wird dann selbst zur Fremdwährung', async () => {
    einstellungen = { 'ai.cost.currency': 'USD' };
    gruppenMitKosten();
    const d = await sicht();
    expect(d.currency).toBe('USD');
    expect(d.total.converted.amount).toBeCloseTo(2, 10);
    expect(d.missingRates).toEqual(['EUR']);
  });

  it('umrechnen: gleiche Währung 1:1, Fremdwährung mit Kurs, ohne Kurs getrennt', () => {
    const r = umrechnen(
      [
        { currency: 'EUR', amount: 1 },
        { currency: 'USD', amount: 10 },
        { currency: 'GBP', amount: 3 },
        { currency: 'GBP', amount: 1 },
      ],
      'EUR',
      new Map([['USD', 0.5]])
    );
    expect(r).toEqual({ currency: 'EUR', amount: 6, missing: [{ currency: 'GBP', amount: 4 }] });
  });
});

// ── Check point: euro limit against the converted sum ─────────────────────────────────────────

describe('Eine Euro-Grenze sperrt gegen die umgerechnete Summe', () => {
  const EURO_REGEL: Regel = {
    id: 1,
    scope: 'instance',
    scope_ref: null,
    limit_tokens: 100_000_000,
    limit_cost: 1,
    currency: 'EUR',
    enforce: true,
    used_tokens: 10,
    used_cost: 0,
    used_costs: { USD: 1.2 },
  };

  async function fehlerVon(p: Promise<unknown>) {
    try {
      await p;
    } catch (err) {
      if (err instanceof AppError) return err;
      throw err;
    }
    return null;
  }

  it('mit Kurs: 1,20 USD × 0,9 = 1,08 € ≥ 1 € ⇒ 429 vor dem Aufruf', async () => {
    regeln = [EURO_REGEL];
    kurse = [{ from_currency: 'USD', to_currency: 'EUR', rate: 0.9 }];
    const err = await fehlerVon(alsNutzerin(() => createChatMessage(frage, undefined, CHAT)));
    expect(err?.code).toBe('AI_BUDGET_EXHAUSTED');
    expect(err?.message).toContain('1,0800 of 1 EUR');
    expect(anbieterAufrufe).toBe(0);
    expect(zeilen()).toHaveLength(0);
  });

  it('über die echte Route /ai/chat: 429 mit der umgerechneten Summe', async () => {
    regeln = [EURO_REGEL];
    kurse = [{ from_currency: 'USD', to_currency: 'EUR', rate: 0.9 }];
    const res = await request(app)
      .post('/api/apps/5/ai/chat')
      .set('Authorization', `Bearer ${token(false)}`)
      .send({ messages: [{ role: 'user', content: 'Frage' }] });
    expect(res.status).toBe(429);
    expect(res.body.code).toBe('AI_BUDGET_EXHAUSTED');
    expect(res.body.details?.budget).toMatchObject({ currency: 'EUR', limitCost: 1 });
    expect(res.body.details?.budget.usedCost).toBeCloseTo(1.08, 10);
    expect(anbieterAufrufe).toBe(0);
  });

  it('Gegenprobe ohne Kurs: keine stille 0-Sperre, aber auch kein stilles Übersehen', async () => {
    regeln = [EURO_REGEL];
    const res = await request(app)
      .post('/api/apps/5/ai/chat')
      .set('Authorization', `Bearer ${token(false)}`)
      .send({ messages: [{ role: 'user', content: 'Frage' }] });
    expect(res.status).toBe(200);
    expect(anbieterAufrufe).toBe(1);
    // The rule's status names what it does not see — the tab displays it.
    const liste = await request(app)
      .get('/api/admin/operations/ai-budgets')
      .set('Authorization', admin);
    expect(liste.body.data.currency).toBe('EUR');
    expect(liste.body.data.rules[0]).toMatchObject({
      usedCost: 0,
      unconvertedCurrencies: ['USD'],
      state: 'ok',
    });
  });

  it('eine Regel in anderer Währung zählt weiter nur genau diese — auch wenn Kurse da sind', async () => {
    regeln = [{ ...EURO_REGEL, currency: 'USD', used_cost: 0.5, used_costs: { USD: 0.5, EUR: 5 } }];
    kurse = [{ from_currency: 'EUR', to_currency: 'USD', rate: 1.1 }];
    const res = await alsNutzerin(() => createChatMessage(frage, undefined, CHAT));
    expect(res.text).toBe('ok');
    const liste = await request(app)
      .get('/api/admin/operations/ai-budgets')
      .set('Authorization', admin);
    expect(liste.body.data.rules[0]).toMatchObject({ usedCost: 0.5, unconvertedCurrencies: [] });
  });

  it('ohne Kostengrenze keine zusätzliche Abfrage je Aufruf (Währung, Kurse)', async () => {
    regeln = [
      { ...EURO_REGEL, limit_cost: null, currency: null, enforce: false, used_costs: null },
    ];
    await alsNutzerin(() => createChatMessage(frage, undefined, CHAT));
    expect(abfragen('ai_exchange_rate')).toHaveLength(0);
    expect(
      queryMock.mock.calls.filter(
        ([sql, p]) =>
          String(sql).includes('instance_setting') && (p as unknown[])?.[0] === 'ai.cost.currency'
      )
    ).toHaveLength(0);
  });
});

// ── Recalculation ───────────────────────────────────────────────────────────────────────────────

describe('Nachberechnung für Zeilen ohne Kosten', () => {
  it('die Vorschau ändert nichts und zeigt Preis, Annahme und Betrag je Gruppe', async () => {
    einstellungen = { 'ai.default_connection': 'openrouter' };
    const res = await request(app)
      .get('/api/admin/operations/ai-costs/backfill')
      .set('Authorization', admin);
    expect(res.status).toBe(200);
    expect(abfragen('UPDATE app.ai_usage')).toHaveLength(0);
    expect(abfragen('INSERT INTO app.audit_log')).toHaveLength(0);
    const vorschau = abfragen('WITH k AS')[0];
    expect(String(vorschau?.[0])).toMatch(/WHERE u\.cost IS NULL/);
    // Without a connection in the row the default connection applies — as a parameter, not guessed.
    expect(vorschau?.[1]).toEqual(['openrouter']);
    const d = res.body.data;
    expect(d).toMatchObject({ defaultConnection: 'openrouter', rows: 11, pricedRows: 9 });
    expect(d.costs).toEqual([{ currency: 'USD', amount: 6.397377 }]);
    expect(d.groups[0]).toMatchObject({
      connectionSlug: 'openrouter',
      model: 'anthropic/claude-sonnet-5',
      connectionAssumed: true,
      price: {
        modelRef: '@openrouter/anthropic/claude-sonnet-5',
        fallback: false,
        currency: 'USD',
      },
    });
    expect(d.groups[1]).toMatchObject({ price: null, cost: null, estimated: true });
  });

  it('die Ausführung ändert nur Zeilen ohne Kosten, kennzeichnet sie und wird auditiert', async () => {
    nachberechnet = 9;
    const res = await request(app)
      .post('/api/admin/operations/ai-costs/backfill')
      .set('Authorization', admin);
    expect(res.status).toBe(200);
    expect(res.body.data).toEqual({ rows: 9, costs: [{ currency: 'USD', amount: 1.5 }] });
    const updates = abfragen('UPDATE app.ai_usage');
    expect(updates).toHaveLength(1);
    const sql = String(updates[0]?.[0]);
    // Protected twice: at selection and in the UPDATE itself (a row that received costs in the
    // meantime stays untouched) — which is why a second run has no effect.
    expect(sql.match(/u\.cost IS NULL/g)).toHaveLength(2);
    expect(sql).toMatch(/cost_source = 'price_list'/);
    const audit = abfragen('INSERT INTO app.audit_log');
    expect(audit).toHaveLength(1);
    const p = audit[0]?.[1] as unknown[];
    expect(p[2]).toBe('recalculate_cost');
    expect(p[3]).toBe('ai_usage');
    expect(JSON.parse(String(p[6]))).toEqual({
      rows: 9,
      costs: [{ currency: 'USD', amount: 1.5 }],
    });
  });

  it('ein zweiter Lauf findet nichts mehr und sagt das', async () => {
    const res = await request(app)
      .post('/api/admin/operations/ai-costs/backfill')
      .set('Authorization', admin);
    expect(res.body.data).toEqual({ rows: 0, costs: [] });
  });
});

// ── Administration ───────────────────────────────────────────────────────────────────────────────────

describe('Preise, Kurse und Instanz-Währung pflegen', () => {
  const setzen = (method: 'post' | 'put', pfad: string, body: Record<string, unknown>) =>
    request(app)
      [method](`/api/admin/operations/ai-costs${pfad}`)
      .set('Authorization', admin)
      .send(body);

  it('ein Preis wird an Verbindung + Modell gebunden, `@verbindung` allein ist der Rückfall', async () => {
    const res = await setzen('post', '/prices', {
      modelRef: '@openrouter/anthropic/claude-sonnet-5',
      inputPerMillion: 3,
      outputPerMillion: 15,
      currency: 'USD',
    });
    expect(res.status).toBe(201);
    expect(res.body.data.modelRef).toBe('@openrouter/anthropic/claude-sonnet-5');
    expect(abfragen('INSERT INTO app.ai_price')[0]?.[1]).toEqual([
      'openrouter',
      'anthropic/claude-sonnet-5',
      3,
      15,
      'USD',
      null,
      'verwalterin',
    ]);
    queryMock.mockClear();
    await setzen('post', '/prices', {
      modelRef: '@env',
      inputPerMillion: 0,
      outputPerMillion: 0,
      currency: 'EUR',
    });
    expect((abfragen('INSERT INTO app.ai_price')[0]?.[1] as unknown[]).slice(0, 2)).toEqual([
      'env',
      null,
    ]);
    expect(abfragen('INSERT INTO app.audit_log')).toHaveLength(1);
  });

  it('lehnt Bezüge ohne Verbindung und negative Preise ab', async () => {
    for (const body of [
      {
        modelRef: 'anthropic/claude-sonnet-5',
        inputPerMillion: 3,
        outputPerMillion: 15,
        currency: 'USD',
      },
      { modelRef: '@openrouter/x', inputPerMillion: -1, outputPerMillion: 1, currency: 'USD' },
      { modelRef: '@openrouter/x', inputPerMillion: 1, outputPerMillion: 1, currency: 'usd' },
    ]) {
      expect((await setzen('post', '/prices', body)).status).toBe(400);
    }
    expect(abfragen('INSERT INTO app.ai_price')).toHaveLength(0);
  });

  it('ein Kurs gilt in die Instanz-Währung, mit Pflege-Datum; für sie selbst gibt es keinen', async () => {
    const res = await setzen('put', '/rates/USD', { rate: 0.92 });
    expect(res.status).toBe(200);
    expect(abfragen('INSERT INTO app.ai_exchange_rate')[0]?.[1]).toEqual([
      'USD',
      'EUR',
      0.92,
      'verwalterin',
    ]);
    expect(res.body.data).toMatchObject({ from: 'USD', to: 'EUR', rate: 0.92 });
    expect(abfragen('INSERT INTO app.audit_log')).toHaveLength(1);
    expect((await setzen('put', '/rates/EUR', { rate: 1 })).status).toBe(400);
    expect((await setzen('put', '/rates/usd', { rate: 1 })).status).toBe(400);
    expect((await setzen('put', '/rates/USD', { rate: 0 })).status).toBe(400);
  });

  it('die Instanz-Währung: drei Großbuchstaben, auditiert', async () => {
    expect((await setzen('put', '/currency', { currency: 'CHF' })).status).toBe(200);
    const audit = abfragen('INSERT INTO app.audit_log');
    expect(audit).toHaveLength(1);
    expect(JSON.parse(String((audit[0]?.[1] as unknown[])[6]))).toEqual({
      'ai.cost.currency': 'CHF',
    });
    expect((await setzen('put', '/currency', { currency: 'Euro' })).status).toBe(400);
  });
});

// ── Global admins only ───────────────────────────────────────────────────────────────────────────

describe('Alle neuen Routen nur für globale Admins', () => {
  const AUFRUFE: Array<[string, () => request.Test]> = [
    ['GET Preise und Kurse', () => request(app).get('/api/admin/operations/ai-costs')],
    [
      'PUT Instanz-Währung',
      () => request(app).put('/api/admin/operations/ai-costs/currency').send({ currency: 'EUR' }),
    ],
    [
      'PUT Kurs',
      () => request(app).put('/api/admin/operations/ai-costs/rates/USD').send({ rate: 0.9 }),
    ],
    ['DELETE Kurs', () => request(app).delete('/api/admin/operations/ai-costs/rates/USD/EUR')],
    [
      'POST Preis',
      () =>
        request(app).post('/api/admin/operations/ai-costs/prices').send({
          modelRef: '@env',
          inputPerMillion: 0,
          outputPerMillion: 0,
          currency: 'EUR',
        }),
    ],
    [
      'PUT Preis',
      () =>
        request(app).put('/api/admin/operations/ai-costs/prices/3').send({
          modelRef: '@env',
          inputPerMillion: 0,
          outputPerMillion: 0,
          currency: 'EUR',
        }),
    ],
    ['DELETE Preis', () => request(app).delete('/api/admin/operations/ai-costs/prices/3')],
    [
      'GET Nachberechnung (Vorschau)',
      () => request(app).get('/api/admin/operations/ai-costs/backfill'),
    ],
    ['POST Nachberechnung', () => request(app).post('/api/admin/operations/ai-costs/backfill')],
  ];
  for (const [name, aufruf] of AUFRUFE) {
    it(`${name}: 401 ohne, 403 mit Nutzer-Token — und keine Abfrage`, async () => {
      expect((await aufruf()).status).toBe(401);
      expect((await aufruf().set('Authorization', `Bearer ${token(false)}`)).status).toBe(403);
      for (const teil of ['ai_price', 'ai_exchange_rate', 'ai_usage', 'ai.cost.currency']) {
        expect(
          queryMock.mock.calls.filter(
            ([sql, p]) => String(sql).includes(teil) || JSON.stringify(p ?? []).includes(teil)
          ),
          teil
        ).toHaveLength(0);
      }
    });
  }
});

// ── Migration 155 ────────────────────────────────────────────────────────────────────────────────

describe('Migration 155', () => {
  const sql = readFileSync(
    resolve(import.meta.dirname, '../../../../db/migrations/155_ki_kosten_euro.sql'),
    'utf8'
  ).replace(/--.*$/gm, '');

  it('Herkunft je Zeile; der Bestand mit Kosten stammt vom Anbieter', () => {
    expect(sql).toMatch(/ADD COLUMN IF NOT EXISTS cost_source TEXT NOT NULL DEFAULT 'none'/);
    expect(sql).toMatch(/UPDATE app\.ai_usage SET cost_source = 'provider' WHERE cost IS NOT NULL/);
    expect(sql).toMatch(/\(cost_source = 'none'\) = \(cost IS NULL\)/);
  });

  it('rechnet selbst nichts nach — keine Kosten aus einer Migration', () => {
    expect(sql).not.toMatch(/SET\s+cost\s*=/i);
    expect(sql).not.toMatch(/INSERT INTO app\.ai_price/);
    expect(sql).not.toMatch(/INSERT INTO app\.ai_exchange_rate/);
  });

  it('ein Preis je Verbindung und Modell; Preis 0 erlaubt, negativ nicht; Kurse > 0', () => {
    expect(sql).toMatch(/CREATE UNIQUE INDEX IF NOT EXISTS uq_ai_price_model/);
    expect(sql).toMatch(/ON app\.ai_price \(connection_slug, COALESCE\(model, ''\)\)/);
    expect(sql).toMatch(/CHECK \(input_per_million >= 0\)/);
    expect(sql).toMatch(/CHECK \(rate > 0\)/);
    expect(sql).toMatch(/PRIMARY KEY \(from_currency, to_currency\)/);
  });
});
