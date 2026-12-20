import { describe, it, expect, vi, beforeEach } from 'vitest';
import request from 'supertest';

const queryMock = vi.fn();
vi.mock('../db/pool.js', () => ({
  pool: { query: queryMock, on: vi.fn(), connect: vi.fn() },
}));

const { createApp } = await import('../app.js');
const { signToken } = await import('../middleware/auth.js');

const app = createApp();
// A test provider that no built-in provider knows: its flags apply as they stand in the token.
// With `local`, `requireAuth` has determined the level fresh since ADR 0171 — and the dev login is off in the test.
const base = { userId: 1, displayName: 'Test', domain: 'morfira', isSuperAdmin: false };
const adminToken = signToken({ ...base, username: 'admin', roles: ['admin'], isAdmin: true });
const superToken = signToken({
  ...base,
  username: 'root',
  roles: ['admin'],
  isAdmin: true,
  isSuperAdmin: true,
});
const userToken = signToken({ ...base, username: 'gast', roles: [], isAdmin: false });

beforeEach(() => {
  queryMock.mockReset().mockResolvedValue({ rows: [], rowCount: 0 });
});

describe('Die Profi-Tür ist eine Vertrauensstufe, keine Einstellung (ADR 0095)', () => {
  it('weist normale Nutzer ab', async () => {
    const res = await request(app)
      .get('/api/admin/stylesheets')
      .set('Authorization', `Bearer ${userToken}`);
    expect(res.status).toBe(403);
  });

  it('weist **Admins** ab, die keine Super-Admins sind', async () => {
    // The core of the decision: whoever may build apps must not thereby rewrite the look of the
    // instance. CSS can generate and hide content — and so lie about data.
    const res = await request(app)
      .get('/api/admin/stylesheets')
      .set('Authorization', `Bearer ${adminToken}`);
    expect(res.status).toBe(403);
  });

  it('lässt den Super-Admin durch', async () => {
    const res = await request(app)
      .get('/api/admin/stylesheets')
      .set('Authorization', `Bearer ${superToken}`);
    expect(res.status).toBe(200);
  });
});

describe('Kompilieren ohne zu speichern', () => {
  it('liefert das gescopte Ergebnis und die Hinweise', async () => {
    const res = await request(app)
      .post('/api/admin/stylesheets/preview')
      .set('Authorization', `Bearer ${superToken}`)
      .send({ appId: 'demo', source: '.karte { color: red }' });
    expect(res.status).toBe(200);
    expect(res.body.data.compiled).toContain('[data-app-scope="demo"] .karte');
    // The own cage always comes first (spike V7).
    expect(res.body.data.compiled).toContain('transform:translateZ(0)');
  });

  it('meldet einen Regelverstoß als Rückmeldung, nicht als Serverfehler', async () => {
    const res = await request(app)
      .post('/api/admin/stylesheets/preview')
      .set('Authorization', `Bearer ${superToken}`)
      .send({ appId: 'demo', source: '@import url("fremd.css");' });
    expect(res.status).toBe(400);
    expect(res.body.code).toBe('STYLESHEET_INVALID');
    expect(res.body.message).toContain('@import');
  });

  it('schreibt beim Ansehen nichts', async () => {
    await request(app)
      .post('/api/admin/stylesheets/preview')
      .set('Authorization', `Bearer ${superToken}`)
      .send({ appId: 'demo', source: '.a { color: red }' });
    const schreibend = queryMock.mock.calls.filter((c) =>
      /INSERT|UPDATE|DELETE/i.test(String(c[0]))
    );
    expect(schreibend).toEqual([]);
  });
});

describe('Auslieferung', () => {
  it('gibt text/css und einen ETag aus', async () => {
    queryMock.mockResolvedValue({
      rows: [{ compiled: '[data-app-scope="demo"] .a{color:red}', app_id: 1 }],
      rowCount: 1,
    });
    const res = await request(app).get('/api/appearance/stylesheet.css?app=demo');
    expect(res.status).toBe(200);
    expect(res.headers['content-type']).toContain('text/css');
    expect(res.headers['etag']).toMatch(/^"[0-9a-f]{32}"$/);
    expect(res.text).toContain('[data-app-scope="demo"]');
  });

  it('antwortet ohne Anmeldung — die öffentliche Ansicht braucht ihr Aussehen', async () => {
    const res = await request(app).get('/api/appearance/stylesheet.css');
    expect(res.status).toBe(200);
  });

  it('liefert 304, wenn der ETag stimmt', async () => {
    queryMock.mockResolvedValue({ rows: [{ compiled: '.x{}', app_id: null }], rowCount: 1 });
    const erst = await request(app).get('/api/appearance/stylesheet.css');
    const zweit = await request(app)
      .get('/api/appearance/stylesheet.css')
      .set('If-None-Match', erst.headers['etag'] as string);
    expect(zweit.status).toBe(304);
  });

  it('nimmt nur wohlgeformte Slugs an — der Rest gilt als „keine App"', async () => {
    const res = await request(app).get(
      '/api/appearance/stylesheet.css?app=' + encodeURIComponent('" ] , *')
    );
    expect(res.status).toBe(200);
    // The parameter ends up as a bind value in the query; an unclean value becomes `null`.
    const letzte = queryMock.mock.calls.at(-1);
    expect((letzte?.[1] as unknown[])[0]).toBeNull();
  });
});
