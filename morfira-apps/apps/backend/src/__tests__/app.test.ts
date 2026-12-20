import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest';
import request from 'supertest';

// Mock DB pool before importing app
vi.mock('../db/pool.js', () => ({
  pool: {
    query: vi.fn().mockResolvedValue({ rows: [], rowCount: 0 }),
    on: vi.fn(),
  },
  checkDbConnection: vi.fn().mockResolvedValue(true),
}));

import { createApp } from '../app.js';
import { signToken } from '../middleware/auth.js';
import { pool } from '../db/pool.js';

const app = createApp();

const adminToken = signToken({
  userId: 1,
  username: 'admin',
  displayName: 'Admin',
  domain: 'morfira',
  roles: ['admin'],
  isAdmin: true,
  isSuperAdmin: false,
});

const userToken = signToken({
  userId: 2,
  username: 'user',
  displayName: 'User',
  domain: 'morfira',
  roles: ['user'],
  isAdmin: false,
  isSuperAdmin: false,
});

describe('GET /api/health', () => {
  it('returns status ok when DB is connected', async () => {
    const res = await request(app).get('/api/health');
    expect(res.status).toBe(200);
    expect(res.body).toMatchObject({ status: 'ok', db: 'connected' });
    expect(typeof res.body.timestamp).toBe('string');
  });
});

describe('404 handler', () => {
  it('returns ApiError format for unknown routes', async () => {
    const res = await request(app).get('/api/does-not-exist');
    expect(res.status).toBe(404);
    expect(res.body).toMatchObject({ code: 'NOT_FOUND' });
  });
});

describe('Auth middleware', () => {
  it('returns 401 without token on protected route', async () => {
    const res = await request(app).get('/api/apps/1/pages/test');
    expect(res.status).toBe(401);
    expect(res.body).toMatchObject({ code: 'UNAUTHORIZED' });
  });

  it('returns 401 with invalid token', async () => {
    const res = await request(app)
      .get('/api/apps/1/pages/test')
      .set('Authorization', 'Bearer invalid.token.here');
    expect(res.status).toBe(401);
    expect(res.body).toMatchObject({ code: 'INVALID_TOKEN' });
  });

  it('passes with valid user token', async () => {
    // Will fail at page load (no DB), but auth should pass → not 401
    const res = await request(app)
      .get('/api/apps/1/pages/test')
      .set('Authorization', `Bearer ${userToken}`);
    expect(res.status).not.toBe(401);
  });
});

describe('POST /api/auth/login', () => {
  // The dev login needs approval and its own password (ADR 0163) — details in dev-login.test.ts.
  const saved = { allow: process.env['ALLOW_DEV_LOGIN'], pw: process.env['DEV_LOGIN_PASSWORD'] };
  beforeEach(() => {
    process.env['NODE_ENV'] = 'development';
    process.env['ALLOW_DEV_LOGIN'] = '1';
    process.env['DEV_LOGIN_PASSWORD'] = 'ein-langes-dev-passwort';
  });
  afterEach(() => {
    if (saved.allow === undefined) delete process.env['ALLOW_DEV_LOGIN'];
    else process.env['ALLOW_DEV_LOGIN'] = saved.allow;
    if (saved.pw === undefined) delete process.env['DEV_LOGIN_PASSWORD'];
    else process.env['DEV_LOGIN_PASSWORD'] = saved.pw;
  });

  it('returns token for valid dev credentials', async () => {
    const res = await request(app)
      .post('/api/auth/login')
      .send({ username: 'admin', password: 'ein-langes-dev-passwort' });
    expect(res.status).toBe(200);
    expect(typeof res.body.token).toBe('string');
  });

  it('returns 401 for wrong password', async () => {
    const res = await request(app)
      .post('/api/auth/login')
      .send({ username: 'admin', password: 'wrong' });
    expect(res.status).toBe(401);
  });

  it('returns 400 for missing credentials', async () => {
    const res = await request(app).post('/api/auth/login').send({});
    expect(res.status).toBe(400);
  });
});

describe('requireAdmin middleware', () => {
  it('admin token passes to admin routes', async () => {
    // Admin token should not get 403; page 404 is expected (no DB)
    const res = await request(app)
      .get('/api/apps/1/pages/any')
      .set('Authorization', `Bearer ${adminToken}`);
    expect(res.status).not.toBe(403);
  });
});

describe('Global admin: applications', () => {
  it('lists apps for an admin', async () => {
    const res = await request(app)
      .get('/api/admin/apps')
      .set('Authorization', `Bearer ${adminToken}`);
    expect(res.status).toBe(200);
    expect(res.body).toMatchObject({ data: [] });
  });

  it('rejects a non-admin with 403', async () => {
    const res = await request(app)
      .get('/api/admin/apps')
      .set('Authorization', `Bearer ${userToken}`);
    expect(res.status).toBe(403);
  });

  it('rejects creation without a token (401)', async () => {
    const res = await request(app).post('/api/admin/apps').send({ slug: 'demo', name: 'Demo' });
    expect(res.status).toBe(401);
  });

  it('validates the create body (400 on missing name)', async () => {
    const res = await request(app)
      .post('/api/admin/apps')
      .set('Authorization', `Bearer ${adminToken}`)
      .send({ slug: 'demo' });
    expect(res.status).toBe(400);
    expect(res.body).toMatchObject({ code: 'VALIDATION_ERROR' });
  });

  it('rejects an invalid slug (400)', async () => {
    const res = await request(app)
      .post('/api/admin/apps')
      .set('Authorization', `Bearer ${adminToken}`)
      .send({ slug: 'Not A Slug', name: 'Demo' });
    expect(res.status).toBe(400);
    expect(res.body).toMatchObject({ code: 'VALIDATION_ERROR' });
  });
});

describe('GET /api/bootstrap (V4)', () => {
  it('returns 401 without a token', async () => {
    const res = await request(app).get('/api/bootstrap');
    expect(res.status).toBe(401);
  });

  it('bundles user + apps + nav in one response', async () => {
    const res = await request(app)
      .get('/api/bootstrap')
      .set('Authorization', `Bearer ${userToken}`);
    expect(res.status).toBe(200);
    expect(res.body.data.user).toMatchObject({ username: 'user', isAdmin: false });
    expect(Array.isArray(res.body.data.apps)).toBe(true);
    // No appId query → nav omitted (null)
    expect(res.body.data.nav).toBeNull();
  });

  it('includes nav when an appId is given and access is allowed', async () => {
    const res = await request(app)
      .get('/api/bootstrap?appId=1')
      .set('Authorization', `Bearer ${adminToken}`); // global admin bypass
    expect(res.status).toBe(200);
    expect(Array.isArray(res.body.data.nav)).toBe(true);
  });
});

describe('GET /api/apps/:appId/nav', () => {
  it('returns 404 APP_NOT_FOUND for a non-existent app (not 200 with empty nav)', async () => {
    // Default mock: every query → rowCount 0, so no pages AND no app row → existence check 404s.
    const res = await request(app)
      .get('/api/apps/99999999/nav')
      .set('Authorization', `Bearer ${adminToken}`);
    expect(res.status).toBe(404);
    expect(res.body.code).toBe('APP_NOT_FOUND');
  });

  it('answers a non-admin without a role with 403 — before saying whether the app exists (ADR 0299)', async () => {
    const res = await request(app)
      .get('/api/apps/99999999/nav')
      .set('Authorization', `Bearer ${userToken}`);
    expect(res.status).toBe(403);
  });

  it('delivers a translated page title in the language of the request (ADR 0026)', async () => {
    const meta = { title: { $i18n: { de: 'Kunden', en: 'Customers' } }, help: 'Nur deutsch' };
    vi.mocked(pool.query).mockImplementation((async (sql: unknown) =>
      String(sql).includes('FROM app.application_page')
        ? { rows: [{ id: 1, slug: 'kunden', parent_id: null, meta, sort_order: 0 }], rowCount: 1 }
        : { rows: [], rowCount: 0 }) as unknown as typeof pool.query);
    try {
      const titel = async (sprache: string) => {
        const res = await request(app)
          .get('/api/apps/7/nav')
          .set('Authorization', `Bearer ${adminToken}`)
          .set('Accept-Language', sprache);
        expect(res.status).toBe(200);
        return res.body.data[0].meta as Record<string, unknown>;
      };
      expect((await titel('en')).title).toBe('Customers');
      expect(await titel('de-DE,de;q=0.9')).toMatchObject({ title: 'Kunden', help: 'Nur deutsch' });
    } finally {
      vi.mocked(pool.query).mockReset();
      vi.mocked(pool.query).mockResolvedValue({ rows: [], rowCount: 0 } as never);
    }
  });
});

describe('DoS hardening', () => {
  it('trusts exactly one reverse-proxy hop (per-client rate limiting behind nginx)', () => {
    expect(createApp().get('trust proxy')).toBe(1);
  });

  it('rejects an oversized JSON body with 413 TOO_LARGE, not a 500', async () => {
    const huge = JSON.stringify({ x: 'a'.repeat(1_100_000) });
    const res = await request(app)
      .post('/api/apps/1/records/x')
      .set('Content-Type', 'application/json')
      .send(huge);
    expect(res.status).toBe(413);
    expect(res.body.code).toBe('TOO_LARGE');
  });

  it('rejects a malformed JSON body with 400 BAD_REQUEST, not a 500', async () => {
    const res = await request(app)
      .post('/api/apps/1/records/x')
      .set('Content-Type', 'application/json')
      .send('{ not valid json');
    expect(res.status).toBe(400);
    expect(res.body.code).toBe('BAD_REQUEST');
  });
});

describe('schema inference endpoint (Datenmodell-Assistent)', () => {
  it('is admin-only like the rest of the admin router', async () => {
    const res = await request(app)
      .post('/api/admin/apps/1/records/infer-schema')
      .set('Authorization', `Bearer ${userToken}`)
      .send({ source: 'collection', collection: 'x' });
    expect(res.status).toBe(403);
  });

  it('validates the source discriminator before doing any work', async () => {
    const res = await request(app)
      .post('/api/admin/apps/1/records/infer-schema')
      .set('Authorization', `Bearer ${adminToken}`)
      .send({ source: 'guesswork' });
    expect(res.status).toBe(400);
  });

  it('derives a proposal from an existing collection without writing anything', async () => {
    const res = await request(app)
      .post('/api/admin/apps/1/records/infer-schema')
      .set('Authorization', `Bearer ${adminToken}`)
      .send({ source: 'collection', collection: 'leer' });
    expect(res.status).toBe(200);
    // The mocked pool returns no rows — the suggestion is empty and says so.
    expect(res.body.data.fields).toEqual([]);
    expect(res.body.data.notes.length).toBeGreaterThan(0);
  });
});

/**
 * Import preview and format settings at the HTTP boundary (data page, rule 15g).
 *
 * The preview endpoint writes nothing — that is exactly why it exists: a wrongly separated CSV
 * **succeeds** as an import and creates a table with one column. What is checked here is that the
 * settings arrive at all and that a read error brings its place found along instead of
 * arriving as a bare 400.
 */
describe('import preview endpoint', () => {
  it('is admin-only like the rest of the admin router', async () => {
    const res = await request(app)
      .post('/api/admin/apps/1/records/import/preview')
      .set('Authorization', `Bearer ${userToken}`)
      .send({ format: 'csv', content: 'a,b\n1,2' });
    expect(res.status).toBe(403);
  });

  it('liest die Datei mit den übergebenen Einstellungen — ohne zu schreiben', async () => {
    const res = await request(app)
      .post('/api/admin/apps/1/records/import/preview')
      .set('Authorization', `Bearer ${adminToken}`)
      .send({ format: 'csv', content: 'name;ort\nAda;Bonn', options: { delimiter: 'semicolon' } });
    expect(res.status).toBe(200);
    expect(res.body.data.fields).toEqual(['name', 'ort']);
    expect(res.body.data.rowCount).toBe(1);
  });

  it('meldet den Verdacht „nur ein Feld" statt ihn zur Tabelle werden zu lassen', async () => {
    const res = await request(app)
      .post('/api/admin/apps/1/records/import/preview')
      .set('Authorization', `Bearer ${adminToken}`)
      .send({ format: 'csv', content: 'name;ort\nAda;Bonn', options: { delimiter: 'comma' } });
    expect(res.status).toBe(200);
    expect(res.body.data.warnings.map((w: { code: string }) => w.code)).toContain('single_field');
  });

  it('ein Lesefehler kommt mit Code und Fundstelle an, nicht als nackte 400', async () => {
    const res = await request(app)
      .post('/api/admin/apps/1/records/import/preview')
      .set('Authorization', `Bearer ${adminToken}`)
      .send({ format: 'csv', content: 'a,b\n1,2,3' });
    expect(res.status).toBe(400);
    expect(res.body.code).toBe('IMPORT_FAILED');
    expect(res.body.details.parse).toMatchObject({ code: 'row_length', row: 2, expected: 2 });
  });

  it('meldet die Format-Einstellungen je Format an die Oberfläche', async () => {
    const res = await request(app)
      .get('/api/admin/apps/1/records/formats')
      .set('Authorization', `Bearer ${adminToken}`);
    expect(res.status).toBe(200);
    const csv = res.body.data.find((f: { format: string }) => f.format === 'csv');
    expect(csv.options.map((o: { key: string }) => o.key)).toContain('delimiter');
  });
});

/**
 * The collection schema's complaints travel structured — the UI translates them
 * via their `code`. A glued-together English sentence would force it to pass it through.
 */
describe('collection schema validation errors', () => {
  it('liefert die Befunde in details.issues, mit Code und Feld', async () => {
    const res = await request(app)
      .put('/api/admin/apps/1/records/schemas/kunden')
      .set('Authorization', `Bearer ${adminToken}`)
      .send({ fields: [{ name: 'status', type: 'select' }] });
    expect(res.status).toBe(400);
    expect(res.body.code).toBe('VALIDATION_ERROR');
    expect(res.body.details.issues[0]).toMatchObject({
      field: 'status',
      code: 'select_without_options',
      severity: 'error',
    });
  });
});
