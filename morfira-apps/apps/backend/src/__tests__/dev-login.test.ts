import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest';
import request from 'supertest';

/**
 * Dev login only with an explicit opt-in and its own password (ADR 0163).
 *
 * Before, it was enough *not* to be in production mode — and that is exactly the default of the
 * bundle (`APPS_NODE_ENV:-development`). Every freshly started instance thus accepted any
 * username with the password `dev`, `admin` as superadmin. This test pins down the three
 * bolts and above all checks that the **old password no longer works**.
 */

vi.mock('../db/pool.js', () => ({
  pool: { query: vi.fn().mockResolvedValue({ rows: [], rowCount: 0 }), connect: vi.fn(), on: vi.fn() },
  queryReadOnly: vi.fn(),
  checkDbConnection: vi.fn().mockResolvedValue(true),
}));

const { createApp } = await import('../app.js');
const { devLoginBlocker, localAuthProvider } = await import('../services/auth/providers/local.js');
const { collectStartupWarnings } = await import('../services/startup-checks.js');

const PASSWORT = 'ein-langes-dev-passwort';
const ENV_KEYS = ['NODE_ENV', 'AUTH_PROVIDER', 'ALLOW_DEV_LOGIN', 'DEV_LOGIN_PASSWORD'] as const;
const saved: Record<string, string | undefined> = {};

beforeEach(() => {
  for (const key of ENV_KEYS) saved[key] = process.env[key];
  process.env['NODE_ENV'] = 'development';
  delete process.env['AUTH_PROVIDER'];
  process.env['ALLOW_DEV_LOGIN'] = '1';
  process.env['DEV_LOGIN_PASSWORD'] = PASSWORT;
});
afterEach(() => {
  for (const key of ENV_KEYS) {
    if (saved[key] === undefined) delete process.env[key];
    else process.env[key] = saved[key];
  }
});

/** A separate app per test: the login limiter (10/min) is per app instance. */
const anmelden = (password: string, username = 'admin') =>
  request(createApp()).post('/api/auth/login').send({ username, password });

describe('Dev-Login: drei Riegel (ADR 0163)', () => {
  it('nimmt das alte feste Passwort `dev` nicht mehr an', async () => {
    const res = await anmelden('dev');
    expect(res.status).toBe(401);
    expect(res.body.token).toBeUndefined();
  });

  it('meldet mit dem eingestellten Passwort an — admin als Superadmin', async () => {
    const res = await anmelden(PASSWORT);
    expect(res.status).toBe(200);
    const payload = JSON.parse(
      Buffer.from((res.body.token as string).split('.')[1] ?? '', 'base64url').toString()
    ) as { isAdmin: boolean; isSuperAdmin: boolean };
    expect(payload.isAdmin).toBe(true);
    expect(payload.isSuperAdmin).toBe(true);
  });

  it('ist ohne ausdrückliche Freigabe gesperrt — auch mit richtigem Passwort', async () => {
    delete process.env['ALLOW_DEV_LOGIN'];
    expect(localAuthProvider.isConfigured()).toBe(false);
    const res = await anmelden(PASSWORT);
    expect(res.status).not.toBe(200);
    expect(res.body.token).toBeUndefined();
  });

  it('ist ohne eigenes oder mit zu kurzem Passwort gesperrt', () => {
    delete process.env['DEV_LOGIN_PASSWORD'];
    expect(devLoginBlocker()).toMatch(/DEV_LOGIN_PASSWORD/);
    process.env['DEV_LOGIN_PASSWORD'] = 'kurz';
    expect(devLoginBlocker()).toMatch(/DEV_LOGIN_PASSWORD/);
    expect(localAuthProvider.isConfigured()).toBe(false);
  });

  it('ist in Produktion gesperrt — auch bei vertipptem NODE_ENV und gesetzter Freigabe', () => {
    for (const nodeEnv of ['production', 'prod', 'Production']) {
      process.env['NODE_ENV'] = nodeEnv;
      expect(devLoginBlocker(), nodeEnv).toMatch(/production/);
    }
  });
});

describe('Dev-Login: der Start sagt es laut', () => {
  const env = (extra: Record<string, string | undefined>) => ({
    NODE_ENV: 'development',
    JWT_SECRET: 'x'.repeat(40),
    COOKIE_SECRET: 'y'.repeat(40),
    ...extra,
  });

  it('warnt, wenn der Dev-Login aktiv ist', () => {
    const warnings = collectStartupWarnings(
      env({ ALLOW_DEV_LOGIN: '1', DEV_LOGIN_PASSWORD: PASSWORT })
    );
    expect(warnings.some((w) => w.includes('Dev-Login ist AKTIV'))).toBe(true);
  });

  it('nennt den Grund, wenn er gesperrt ist', () => {
    expect(collectStartupWarnings(env({})).join(' ')).toMatch(/ALLOW_DEV_LOGIN=1 fehlt/);
    expect(collectStartupWarnings(env({ ALLOW_DEV_LOGIN: '1' })).join(' ')).toMatch(
      /DEV_LOGIN_PASSWORD fehlt/
    );
  });

  it('schweigt, wenn ein anderer Anbieter läuft', () => {
    const warnings = collectStartupWarnings(env({ AUTH_PROVIDER: 'oidc' }));
    expect(warnings.some((w) => w.includes('Dev-Login'))).toBe(false);
  });
});
