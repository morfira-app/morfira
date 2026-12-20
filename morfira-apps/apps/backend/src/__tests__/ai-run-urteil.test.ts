import { describe, it, expect, vi, beforeEach } from 'vitest';
import request from 'supertest';

const query = vi.fn();
vi.mock('../db/pool.js', () => ({
  pool: { query, on: vi.fn() },
  checkDbConnection: vi.fn().mockResolvedValue(true),
}));

const { rateAiRun, ratingsForConversation } = await import('../services/ai/ai-runs.js');
const { createApp } = await import('../app.js');
const { signToken } = await import('../middleware/auth.js');

const app = createApp();
const token = (username: string) =>
  signToken({
    userId: 1,
    username,
    displayName: username,
    domain: 'morfira',
    roles: ['admin'],
    isAdmin: true,
    isSuperAdmin: false,
  });

/**
 * ADR 0121 — the verdict on the run. Decision E3: everyone sees and rates
 * **only their own** runs.
 */
describe('rateAiRun — die Grenze steht in der Abfrage', () => {
  beforeEach(() => query.mockReset());

  it('bewertet den eigenen Lauf', async () => {
    query.mockResolvedValue({ rowCount: 1 });
    expect(await rateAiRun(42, 'admin', 'down', 'erwartet hatte ich einen Dialog')).toBe(true);
    const [sql, werte] = query.mock.calls[0] as [string, unknown[]];
    // E3 lives in the condition, not in a check before it: a place that cannot be
    // forgotten.
    expect(sql).toMatch(/WHERE id = \$1 AND username = \$2/);
    expect(werte).toEqual([42, 'admin', 'down', 'erwartet hatte ich einen Dialog']);
  });

  it('trifft nichts, wenn der Lauf einem anderen gehört', async () => {
    query.mockResolvedValue({ rowCount: 0 });
    expect(await rateAiRun(42, 'fremder', 'up')).toBe(false);
  });

  it('kappt eine sehr lange Erwartung, statt sie abzulehnen', async () => {
    query.mockResolvedValue({ rowCount: 1 });
    await rateAiRun(1, 'admin', 'down', 'x'.repeat(9000));
    const werte = query.mock.calls[0]?.[1] as unknown[];
    expect((werte[3] as string).length).toBe(4000);
  });

  it('ohne Erwartung bleibt das Feld leer — der Daumen nach oben braucht keinen Satz', async () => {
    query.mockResolvedValue({ rowCount: 1 });
    await rateAiRun(1, 'admin', 'up');
    expect((query.mock.calls[0]?.[1] as unknown[])[3]).toBeNull();
  });
});

describe('ratingsForConversation', () => {
  beforeEach(() => query.mockReset());

  it('liefert nur die eigenen Urteile des Fadens', async () => {
    query.mockResolvedValue({ rows: [{ id: 7, rating: 'down', expectation: 'anders' }] });
    const r = await ratingsForConversation(3, 'admin');
    expect(r).toEqual([{ id: 7, rating: 'down', expectation: 'anders' }]);
    const [sql, werte] = query.mock.calls[0] as [string, unknown[]];
    expect(sql).toMatch(/conversation_id = \$1 AND username = \$2/);
    expect(werte).toEqual([3, 'admin']);
  });
});

describe('POST /api/admin/ai-runs/:id/rating', () => {
  beforeEach(() => query.mockReset());

  it('nimmt ein Urteil entgegen', async () => {
    query.mockResolvedValue({ rowCount: 1 });
    const res = await request(app)
      .post('/api/admin/ai-runs/42/rating')
      .set('Authorization', `Bearer ${token('admin')}`)
      .send({ rating: 'down', expectation: 'der Dialog fehlte' });
    expect(res.status).toBe(200);
    expect(res.body.data.rating).toBe('down');
  });

  it('lehnt alles ab, was nicht up oder down ist', async () => {
    for (const rating of ['toll', '', 3, null]) {
      const res = await request(app)
        .post('/api/admin/ai-runs/42/rating')
        .set('Authorization', `Bearer ${token('admin')}`)
        .send({ rating });
      expect(res.status).toBe(400);
    }
  });

  it('antwortet auf einen fremden Lauf wie auf einen nicht vorhandenen', async () => {
    // Whoever looks for foreign runs should not learn from the answer whether they exist.
    query.mockResolvedValue({ rowCount: 0 });
    const res = await request(app)
      .post('/api/admin/ai-runs/42/rating')
      .set('Authorization', `Bearer ${token('fremder')}`)
      .send({ rating: 'up' });
    expect(res.status).toBe(404);
  });

  it('verlangt eine Anmeldung', async () => {
    const res = await request(app).post('/api/admin/ai-runs/42/rating').send({ rating: 'up' });
    expect(res.status).toBe(401);
  });
});
