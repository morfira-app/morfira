import { describe, it, expect, vi, beforeEach } from 'vitest';
import request from 'supertest';
import { alsMitglied } from './helpers/rolle.js';

/**
 * Rows of a released view for embedding in a note (ADR 0520).
 *
 * The promise: the route is only a door to the assistant's facade (`queryView`) — it reads with
 * the asker's context, takes from the caller only view, amount and sorting, and passes through
 * neither filters nor metrics nor required fields.
 */

const queryMock = vi.fn();
vi.mock('../db/pool.js', () => ({
  pool: { query: queryMock, on: vi.fn() },
  ddlPool: { query: vi.fn(), connect: vi.fn(), on: vi.fn() },
  readPool: { query: vi.fn(), connect: vi.fn(), on: vi.fn() },
  queryReadOnly: vi.fn(),
  checkDbConnection: vi.fn().mockResolvedValue(true),
}));
const queryView = vi.fn();
vi.mock('../services/assistant/query-view.js', async (orig) => ({
  ...(await orig<Record<string, unknown>>()),
  queryView: (...a: unknown[]) => queryView(...a),
}));

const { createApp } = await import('../app.js');
const { signToken } = await import('../middleware/auth.js');
const { QueryViewError } = await import('../services/assistant/query-view.js');

const app = createApp();
const token = signToken({
  userId: 3,
  username: 'anna',
  displayName: 'Anna',
  domain: 'morfira',
  roles: ['user'],
  isAdmin: false,
  isSuperAdmin: false,
});
const post = (body: Record<string, unknown>) =>
  request(app)
    .post('/api/apps/3/assistant/views/rows')
    .set('Authorization', `Bearer ${token}`)
    .send(body);

beforeEach(() => {
  queryMock.mockReset();
  queryMock.mockImplementation(() => alsMitglied());
  queryView.mockReset();
  queryView.mockResolvedValue({
    view: 'auftraege.liste',
    page: { slug: 'auftraege', title: 'Aufträge' },
    total: 12,
    rows: [{ kunde: 'Meier', betrag: 1200 }],
    truncated: true,
  });
});

describe('POST /assistant/views/rows', () => {
  it('liest über die Fassade mit dem Kontext des Fragenden', async () => {
    const res = await post({ view: 'auftraege.liste', limit: 5, sort: { field: 'betrag', dir: 'desc' } });
    expect(res.status).toBe(200);
    expect(res.body.data).toMatchObject({ total: 12, truncated: true, rows: [{ kunde: 'Meier' }] });
    const [appId, args, context] = queryView.mock.calls[0]!;
    expect(appId).toBe(3);
    expect(args).toEqual({ view: 'auftraege.liste', limit: 5, sort: { field: 'betrag', dir: 'desc' } });
    expect((context as { user: { USERNAME: string } }).user.USERNAME).toBe('anna');
  });

  it('reicht weder Filter noch Kennzahlen noch Pflichtangaben durch', async () => {
    await post({
      view: 'auftraege.liste',
      filters: [{ field: 'geheim', op: 'eq', value: 1 }],
      aggregates: [{ field: 'betrag', fn: 'sum' }],
      params: { 'user.USERNAME': 'chef' },
    });
    expect(queryView.mock.calls[0]![1]).toEqual({ view: 'auftraege.liste' });
  });

  it('eine unbekannte oder nicht freigegebene Ansicht ist 404, eine falsche Angabe 400', async () => {
    queryView.mockRejectedValueOnce(new QueryViewError('gibt es nicht', 'view-unknown'));
    expect((await post({ view: 'x.y' })).status).toBe(404);
    queryView.mockRejectedValueOnce(new QueryViewError('Feld unbekannt', 'field-unknown'));
    expect((await post({ view: 'x.y', sort: { field: 'nix' } })).status).toBe(400);
    expect((await post({ view: 'x.y', limit: 500 })).status).toBe(400);
    expect((await post({})).status).toBe(400);
  });

  it('ohne Anmeldung gibt es nichts', async () => {
    const res = await request(app).post('/api/apps/3/assistant/views/rows').send({ view: 'a.b' });
    expect(res.status).toBe(401);
    expect(queryView).not.toHaveBeenCalled();
  });
});
