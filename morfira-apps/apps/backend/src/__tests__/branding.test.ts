import { describe, it, expect, vi, beforeEach } from 'vitest';
import request from 'supertest';

const queryMock = vi.fn();
vi.mock('../db/pool.js', () => ({
  pool: { query: queryMock, on: vi.fn() },
  checkDbConnection: vi.fn().mockResolvedValue(true),
}));

const { createApp } = await import('../app.js');
const { signToken } = await import('../middleware/auth.js');

const app = createApp();
const base = {
  userId: 1,
  displayName: 'X',
  domain: 'morfira',
  isSuperAdmin: false,
} as const;
const adminToken = signToken({ ...base, username: 'admin', roles: ['admin'], isAdmin: true });
const userToken = signToken({ ...base, username: 'user', roles: [], isAdmin: false });

beforeEach(() => {
  queryMock.mockReset().mockResolvedValue({ rows: [], rowCount: 0 });
});

describe('GET /api/branding', () => {
  it('requires authentication', async () => {
    const res = await request(app).get('/api/branding');
    expect(res.status).toBe(401);
  });

  it('returns logo + title for any signed-in user', async () => {
    queryMock.mockImplementation((_sql: string, params?: unknown[]) => {
      const key = params?.[0];
      if (key === 'branding.logo_url')
        return Promise.resolve({ rows: [{ value: 'https://x/logo.png' }] });
      if (key === 'branding.title') return Promise.resolve({ rows: [{ value: 'Mein System' }] });
      return Promise.resolve({ rows: [] });
    });
    const res = await request(app).get('/api/branding').set('Authorization', `Bearer ${userToken}`);
    expect(res.status).toBe(200);
    // `appSwitcher` has been part of the response since 2026-08-11: the shell decides its layout by it
    // and therefore gets it from the same query as logo and name — without an entry the default.
    // `appearance` has been part of it since ADR 0091: the shell builds the cascade from it and needs
    // the instance default in the same step as logo and name — without an entry it is `null`.
    expect(res.body.data).toEqual({
      logoUrl: 'https://x/logo.png',
      title: 'Mein System',
      appSwitcher: 'sidebar',
      appearance: null,
      startApp: null,
      idleMinutes: 60,
      aiMailNotice: true,
      // Language settings since ADR 0589: the shell applies them in the same step.
      locale: { default: 'de', user: null, region: 'DE', currency: 'EUR' },
    });
  });
});

describe('PUT /api/admin/instance-settings', () => {
  it('is admin-only', async () => {
    const res = await request(app)
      .put('/api/admin/instance-settings')
      .set('Authorization', `Bearer ${userToken}`)
      .send({ title: 'Hack' });
    expect(res.status).toBe(403);
  });

  it('rejects an unsafe logo URL', async () => {
    const res = await request(app)
      .put('/api/admin/instance-settings')
      .set('Authorization', `Bearer ${adminToken}`)
      .send({ logoUrl: 'javascript:alert(1)' });
    expect(res.status).toBe(400);
  });

  it('accepts an https logo URL and persists it', async () => {
    const res = await request(app)
      .put('/api/admin/instance-settings')
      .set('Authorization', `Bearer ${adminToken}`)
      .send({ logoUrl: 'https://x/logo.png', title: 'Mein System' });
    expect(res.status).toBe(200);
    // The logo upsert must have run with the branding key + url as bind params.
    const upsert = queryMock.mock.calls.find(
      (c) =>
        typeof c[0] === 'string' && (c[0] as string).includes('INSERT INTO app.instance_setting')
    );
    expect(upsert).toBeTruthy();
    expect((upsert?.[1] as unknown[])[0]).toBe('branding.logo_url');
    expect((upsert?.[1] as unknown[])[1]).toBe('https://x/logo.png');
  });

  it('nimmt ein geprüftes Erscheinungsbild an und legt es unter einem Schlüssel ab', async () => {
    const res = await request(app)
      .put('/api/admin/instance-settings')
      .set('Authorization', `Bearer ${adminToken}`)
      .send({ appearance: { preset: 'clear-teal', accent: '#0d9488', neutral: 'slate' } });
    expect(res.status).toBe(200);
    const upsert = queryMock.mock.calls.find(
      (c) =>
        typeof c[0] === 'string' &&
        (c[0] as string).includes('INSERT INTO app.instance_setting') &&
        (c[1] as unknown[])[0] === 'ui.appearance'
    );
    expect(upsert).toBeTruthy();
    // One key, one JSON record (E6): written atomically, read atomically.
    expect(JSON.parse((upsert?.[1] as unknown[])[1] as string)).toEqual({
      preset: 'clear-teal',
      accent: '#0d9488',
      neutral: 'slate',
    });
  });

  it('weist ein ungültiges Erscheinungsbild ab, statt es still zu verwerfen', async () => {
    for (const kaputt of [
      { accent: 'red; background:url(x)' },
      { neutral: 'regenbogen' },
      { fontFamily: 'Inter; background:url(x)' },
      { colorScheme: 'neon' },
    ]) {
      const res = await request(app)
        .put('/api/admin/instance-settings')
        .set('Authorization', `Bearer ${adminToken}`)
        .send({ appearance: kaputt });
      expect(res.status, JSON.stringify(kaputt)).toBe(400);
    }
  });

  it('löscht die Vorgabe bei null — „nichts eingestellt" bleibt ein eigener Zustand', async () => {
    const res = await request(app)
      .put('/api/admin/instance-settings')
      .set('Authorization', `Bearer ${adminToken}`)
      .send({ appearance: null });
    expect(res.status).toBe(200);
    const del = queryMock.mock.calls.find(
      (c) =>
        typeof c[0] === 'string' &&
        (c[0] as string).includes('DELETE FROM app.instance_setting') &&
        (c[1] as unknown[])[0] === 'ui.appearance'
    );
    expect(del).toBeTruthy();
  });

  it('clears a field when given an empty value', async () => {
    const res = await request(app)
      .put('/api/admin/instance-settings')
      .set('Authorization', `Bearer ${adminToken}`)
      .send({ logoUrl: '' });
    expect(res.status).toBe(200);
    const del = queryMock.mock.calls.find(
      (c) =>
        typeof c[0] === 'string' && (c[0] as string).includes('DELETE FROM app.instance_setting')
    );
    expect(del).toBeTruthy();
    expect((del?.[1] as unknown[])[0]).toBe('branding.logo_url');
  });
});

describe('GET /api/public/apps/:appId — Erscheinungsbild für die anonyme Ansicht (ADR 0094)', () => {
  it('liefert Theme der App **und** Instanz-Vorgabe mit', async () => {
    // The reason for this test: the public view is the only page that an
    // outsider sees — and until ADR 0094 it was the only unbranded one. If the
    // instance default is missing here, the cascade lacks its upper half without anyone noticing.
    const theme = { accent: '#b45309', neutral: 'stone' };
    queryMock.mockImplementation((sql: string, params?: unknown[]) => {
      if (String(sql).includes('FROM app.application')) {
        return Promise.resolve({
          rows: [{ id: 1, slug: 'schau', name: 'Schaufenster', meta: { theme } }],
          rowCount: 1,
        });
      }
      if (params?.[0] === 'ui.appearance') {
        return Promise.resolve({ rows: [{ value: JSON.stringify({ neutral: 'slate' }) }] });
      }
      return Promise.resolve({ rows: [] });
    });
    const res = await request(app).get('/api/public/apps/1');
    expect(res.status).toBe(200);
    expect(res.body.data.meta.theme).toEqual(theme);
    expect(res.body.data.appearance).toEqual({ neutral: 'slate' });
  });
});
