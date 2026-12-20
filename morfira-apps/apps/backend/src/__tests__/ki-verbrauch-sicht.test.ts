import { describe, it, expect, vi, beforeEach } from 'vitest';
import request from 'supertest';

/**
 * Guard for ADR 0180, phase 2 “Sicht” (view): `GET /api/admin/operations/ai-usage`.
 *
 * The cost bearers are usernames — who asks how much is information about people. So first the
 * boundary (global admins only), then the arithmetic: tokens are summed, costs stay separate per
 * currency, the estimated share is shown, and the “day” is the instance's day.
 */

const queryMock = vi.fn();
vi.mock('../db/pool.js', () => ({
  pool: { query: queryMock, connect: vi.fn(), on: vi.fn() },
  queryReadOnly: vi.fn(),
  checkDbConnection: vi.fn().mockResolvedValue(true),
}));

const { createApp } = await import('../app.js');
const { signToken } = await import('../middleware/auth.js');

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

let zeitzone: string | null = null;

/** A group row as `pg` returns it — sums as strings. */
function gruppe(
  key: string,
  label: string,
  currency: string | null,
  werte: { calls: number; ein: number; aus: number; geschaetzt?: number; kosten?: string },
  heute: { calls: number; ein: number; aus: number; kosten?: string } = { calls: 0, ein: 0, aus: 0 }
) {
  return {
    key,
    label,
    currency,
    calls: String(werte.calls),
    input_tokens: String(werte.ein),
    output_tokens: String(werte.aus),
    estimated_tokens: werte.geschaetzt === undefined ? null : String(werte.geschaetzt),
    cost: werte.kosten ?? null,
    today_calls: heute.calls ? String(heute.calls) : null,
    today_input: heute.ein ? String(heute.ein) : null,
    today_output: heute.aus ? String(heute.aus) : null,
    today_cost: heute.kosten ?? null,
  };
}

beforeEach(() => {
  zeitzone = null;
  queryMock.mockReset().mockImplementation((sql: string, params?: unknown[]) => {
    const rows = (r: unknown[]) => Promise.resolve({ rows: r, rowCount: r.length });
    if (sql.includes('instance_setting')) {
      return rows(params?.[0] === 'ai.usage.timezone' && zeitzone ? [{ value: zeitzone }] : []);
    }
    if (sql.includes('generate_series')) {
      return rows([
        { day: '2026-09-23', calls: '0', input_tokens: '0', output_tokens: '0' },
        { day: '2026-09-24', calls: '4', input_tokens: '1200', output_tokens: '80' },
      ]);
    }
    if (!sql.includes('FROM app.ai_usage u')) return rows([]);
    if (sql.includes(`'all' AS key`)) {
      return rows([
        gruppe('all', 'all', 'USD', { calls: 3, ein: 900, aus: 60, kosten: '0.012' }),
        gruppe(
          'all',
          'all',
          null,
          { calls: 5, ein: 400, aus: 40, geschaetzt: 120 },
          { calls: 1, ein: 100, aus: 10 }
        ),
      ]);
    }
    if (sql.includes('LEFT JOIN app.application a')) {
      return rows([
        gruppe('7', 'Wissen', null, { calls: 1, ein: 50, aus: 5 }),
        gruppe(
          '5',
          'Rechnungen',
          'USD',
          { calls: 3, ein: 900, aus: 60, kosten: '0.012' },
          { calls: 1, ein: 300, aus: 20, kosten: '0.004' }
        ),
        gruppe('5', 'Rechnungen', 'EUR', { calls: 1, ein: 10, aus: 1, kosten: '0.5' }),
      ]);
    }
    if (sql.includes('u.bearer AS key')) {
      return rows([gruppe('nutzerin', 'nutzerin', null, { calls: 8, ein: 1300, aus: 100 })]);
    }
    if (sql.includes('u.kind AS key')) {
      return rows([gruppe('builder', 'builder', null, { calls: 8, ein: 1300, aus: 100 })]);
    }
    return rows([gruppe('@router/m', '@router/m', null, { calls: 8, ein: 1300, aus: 100 })]);
  });
});

describe('Sicht „KI-Verbrauch" (ADR 0180, Phase 2)', () => {
  it('ohne Anmeldung 401, für Nicht-Admins 403 — die Kostenträger sind Nutzernamen', async () => {
    const anonym = await request(app).get('/api/admin/operations/ai-usage');
    expect(anonym.status).toBe(401);
    const nutzer = await request(app)
      .get('/api/admin/operations/ai-usage')
      .set('Authorization', `Bearer ${token(false)}`);
    expect(nutzer.status).toBe(403);
    expect(
      queryMock.mock.calls.some(([sql]) => String(sql).includes('app.ai_usage')),
      'vor der Grenze wird nichts gelesen'
    ).toBe(false);
  });

  it('liefert Summen für heute und 30 Tage, Kosten je Währung und den geschätzten Anteil', async () => {
    const res = await request(app)
      .get('/api/admin/operations/ai-usage')
      .set('Authorization', `Bearer ${token(true)}`);
    expect(res.status).toBe(200);
    const d = res.body.data;
    expect(d.days).toBe(30);
    expect(d.total).toMatchObject({
      calls: 8,
      inputTokens: 1300,
      outputTokens: 100,
      estimatedTokens: 120,
      costs: [{ currency: 'USD', amount: 0.012 }],
      today: { calls: 1, inputTokens: 100, outputTokens: 10, costs: [] },
    });

    // Per app: tokens summed across the currencies, costs separate — never dollars plus euros.
    const rechnungen = d.byApp.find((b: { key: string }) => b.key === '5');
    expect(rechnungen).toMatchObject({
      label: 'Rechnungen',
      calls: 4,
      inputTokens: 910,
      outputTokens: 61,
      costs: [
        { currency: 'USD', amount: 0.012 },
        { currency: 'EUR', amount: 0.5 },
      ],
      today: { calls: 1, inputTokens: 300, costs: [{ currency: 'USD', amount: 0.004 }] },
    });
    // Sorted by usage, not by the database's order.
    expect(d.byApp.map((b: { key: string }) => b.key)).toEqual(['5', '7']);
    expect(d.byBearer[0]).toMatchObject({ key: 'nutzerin', calls: 8 });
    expect(d.byKind[0]).toMatchObject({ key: 'builder' });
    expect(d.byModel[0]).toMatchObject({ key: '@router/m' });
    expect(d.daily).toEqual([
      { day: '2026-09-23', calls: 0, inputTokens: 0, outputTokens: 0 },
      { day: '2026-09-24', calls: 4, inputTokens: 1200, outputTokens: 80 },
    ]);
  });

  it('zählt den Tag in der Zeitzone der Instanz — Vorgabe Europe/Berlin, Unsinn fällt zurück', async () => {
    const zonen = async () => {
      queryMock.mockClear();
      await request(app)
        .get('/api/admin/operations/ai-usage')
        .set('Authorization', `Bearer ${token(true)}`);
      const gruppenAbfragen = queryMock.mock.calls.filter(([sql]) =>
        String(sql).includes('FROM app.ai_usage u')
      );
      expect(gruppenAbfragen.length).toBeGreaterThan(0);
      return new Set(gruppenAbfragen.map(([, p]) => (p as unknown[])[0]));
    };
    expect(await zonen()).toEqual(new Set(['Europe/Berlin']));
    zeitzone = 'America/New_York';
    expect(await zonen()).toEqual(new Set(['America/New_York']));
    zeitzone = 'Mars/Olympus_Mons';
    expect(await zonen()).toEqual(new Set(['Europe/Berlin']));
  });

  it('grenzt jede Abfrage auf die Zeitspanne ein, statt die ganze Tabelle zu lesen', async () => {
    await request(app)
      .get('/api/admin/operations/ai-usage')
      .set('Authorization', `Bearer ${token(true)}`);
    const abfragen = queryMock.mock.calls
      .map(([sql]) => String(sql))
      .filter((sql) => sql.includes('app.ai_usage'));
    // Seven groupings (since ADR 0463 also per origin and its breakdown) and the
    // daily trend.
    expect(abfragen).toHaveLength(8);
    for (const sql of abfragen) expect(sql).toMatch(/u\.created_at >=/);
  });
});
