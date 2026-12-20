import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest';
import request from 'supertest';

vi.mock('../db/pool.js', () => ({
  pool: {
    query: vi.fn().mockResolvedValue({ rows: [], rowCount: 0 }),
    connect: vi.fn(),
    on: vi.fn(),
  },
  queryReadOnly: vi.fn(),
  checkDbConnection: vi.fn().mockResolvedValue(true),
}));

const { createApp } = await import('../app.js');
const { registerAuthProvider, getActiveAuthProvider, activeAuthProviderType } =
  await import('../services/auth/registry.js');
const { localAuthProvider } = await import('../services/auth/providers/local.js');
const {
  oidcAuthProvider,
  identityFromClaims,
  validateIdTokenClaims,
  decodeJwtPayload,
  clearOidcDiscoveryCache,
} = await import('../services/auth/providers/oidc.js');
type AuthProvider = import('../services/auth/types.js').AuthProvider;

const app = createApp();

const ENV_KEYS = [
  'AUTH_PROVIDER',
  'NODE_ENV',
  'OIDC_ISSUER',
  'OIDC_CLIENT_ID',
  'OIDC_CLIENT_SECRET',
  'OIDC_ADMIN_GROUPS',
  'OIDC_REDIRECT_URI',
  'ALLOW_DEV_LOGIN',
  'DEV_LOGIN_PASSWORD',
] as const;
const savedEnv: Record<string, string | undefined> = {};

beforeEach(() => {
  for (const key of ENV_KEYS) savedEnv[key] = process.env[key];
  clearOidcDiscoveryCache();
});

afterEach(() => {
  for (const key of ENV_KEYS) {
    if (savedEnv[key] === undefined) delete process.env[key];
    else process.env[key] = savedEnv[key];
  }
  vi.unstubAllGlobals();
});

function fakeIdToken(claims: Record<string, unknown>): string {
  const enc = (obj: unknown) => Buffer.from(JSON.stringify(obj)).toString('base64url');
  return `${enc({ alg: 'RS256' })}.${enc(claims)}.signature`;
}

describe('auth provider registry (G3)', () => {
  it('defaults to the local provider and lets env switch the active one', () => {
    delete process.env['AUTH_PROVIDER'];
    expect(activeAuthProviderType()).toBe('local');
    expect(getActiveAuthProvider()).toBe(localAuthProvider);

    process.env['AUTH_PROVIDER'] = 'oidc';
    expect(getActiveAuthProvider()).toBe(oidcAuthProvider);
  });

  it('a custom provider plugs in via registerAuthProvider + env, without touching the router', async () => {
    const stub: AuthProvider = {
      isConfigured: () => true,
      authenticate: async () => ({ username: 'jane', isAdmin: false, groups: ['crew'] }),
    };
    registerAuthProvider('stub', stub);
    process.env['AUTH_PROVIDER'] = 'stub';

    const res = await request(app)
      .post('/api/auth/login')
      .send({ username: 'whatever', password: 'whatever' });

    expect(res.status).toBe(200);
    const payload = decodeJwtPayload(res.body.token as string);
    expect(payload['username']).toBe('jane');
    expect(payload['roles']).toEqual(['crew']);
    expect(payload['isAdmin']).toBe(false);
    expect(payload['domain']).toBe('stub');
  });
});

describe('multi-provider (AUTH_PROVIDER list, G3)', () => {
  it('lists every active provider and requires a choice when several allow credentials', async () => {
    const second: AuthProvider = {
      isConfigured: () => true,
      authenticate: async () => ({ username: 'svc', isAdmin: false, groups: [] }),
    };
    registerAuthProvider('cred2', second);
    delete process.env['NODE_ENV']; // dev + Freigabe + Passwort → the local provider is configured
    process.env['ALLOW_DEV_LOGIN'] = '1';
    process.env['DEV_LOGIN_PASSWORD'] = 'ein-langes-dev-passwort';
    process.env['AUTH_PROVIDER'] = 'local,cred2';

    // Own app instance → own rate-limit budget (the tight authLimiter is shared per app).
    const mpApp = createApp();

    const list = await request(mpApp).get('/api/auth/providers');
    expect(list.body.data.providers.map((p: { type: string }) => p.type)).toEqual(['local', 'cred2']);

    // Two credential providers active + no choice → ambiguous (400), even with a valid dev password.
    const ambiguous = await request(mpApp)
      .post('/api/auth/login')
      .send({ username: 'x', password: 'ein-langes-dev-passwort' });
    expect(ambiguous.status).toBe(400);

    // Naming the provider resolves it; the token's domain is the chosen provider.
    const chosen = await request(mpApp)
      .post('/api/auth/login')
      .send({ username: 'x', password: 'y', provider: 'cred2' });
    expect(chosen.status).toBe(200);
    expect(decodeJwtPayload(chosen.body.token as string)['domain']).toBe('cred2');
  });
});

describe('local provider production guard (G3 acceptance)', () => {
  it('rejects the dev login in NODE_ENV=production', async () => {
    process.env['NODE_ENV'] = 'production';
    delete process.env['AUTH_PROVIDER'];

    expect(localAuthProvider.isConfigured()).toBe(false);
    const res = await request(app)
      .post('/api/auth/login')
      .send({ username: 'admin', password: 'dev' });
    expect(res.status).toBe(503);
    expect(res.body.code).toBe('AUTH_NOT_CONFIGURED');
  });

  it('reports no available login methods in production via /providers', async () => {
    process.env['NODE_ENV'] = 'production';
    delete process.env['AUTH_PROVIDER'];

    const res = await request(app).get('/api/auth/providers');
    expect(res.status).toBe(200);
    expect(res.body.data).toEqual({
      providers: [{ type: 'local', label: 'Dev login', passwordLogin: false, redirectLogin: false }],
      defaultLocale: 'de',
    });
  });
});

describe('oidc claim helpers', () => {
  const cfg = {
    usernameClaim: 'preferred_username',
    groupsClaim: 'groups',
    adminGroups: ['morfira-admins'],
  };

  it('maps claims to the platform identity (groups → roles, admin via group)', () => {
    const identity = identityFromClaims(
      { preferred_username: 'erika', name: 'Erika M', groups: ['morfira-admins', 'users'] },
      cfg
    );
    expect(identity).toEqual({
      username: 'erika',
      displayName: 'Erika M',
      isAdmin: true,
      groups: ['morfira-admins', 'users'],
    });
  });

  it('falls back to sub and stays non-admin without a matching group', () => {
    const identity = identityFromClaims({ sub: 'u-123', groups: ['users'] }, cfg);
    expect(identity.username).toBe('u-123');
    expect(identity.isAdmin).toBe(false);
  });

  it('validates iss/aud/exp/nonce and rejects mismatches', () => {
    const now = 1_000_000;
    const base = { iss: 'https://idp', aud: 'client', exp: now + 60, nonce: 'n1' };
    const expected = { issuer: 'https://idp', clientId: 'client', nonce: 'n1', nowSeconds: now };

    expect(() => validateIdTokenClaims(base, expected)).not.toThrow();
    expect(() => validateIdTokenClaims({ ...base, iss: 'https://evil' }, expected)).toThrow();
    expect(() => validateIdTokenClaims({ ...base, aud: 'other' }, expected)).toThrow();
    expect(() => validateIdTokenClaims({ ...base, exp: now - 1 }, expected)).toThrow();
    expect(() => validateIdTokenClaims({ ...base, nonce: 'other' }, expected)).toThrow();
    // aud may be an array containing the client id
    expect(() => validateIdTokenClaims({ ...base, aud: ['client', 'x'] }, expected)).not.toThrow();
  });
});

describe('oidc redirect flow (mocked IdP)', () => {
  function stubIdp(idToken: string) {
    vi.stubGlobal(
      'fetch',
      vi.fn(async (input: string | URL) => {
        const url = String(input);
        if (url.includes('.well-known')) {
          return new Response(
            JSON.stringify({
              authorization_endpoint: 'https://idp.example/authorize',
              token_endpoint: 'https://idp.example/token',
            })
          );
        }
        if (url.includes('/token')) {
          return new Response(JSON.stringify({ id_token: idToken }));
        }
        throw new Error(`Unexpected fetch: ${url}`);
      })
    );
  }

  function stubOidcEnv() {
    process.env['AUTH_PROVIDER'] = 'oidc';
    process.env['OIDC_ISSUER'] = 'https://idp.example';
    process.env['OIDC_CLIENT_ID'] = 'morfira';
    process.env['OIDC_CLIENT_SECRET'] = 'shhh';
    process.env['OIDC_ADMIN_GROUPS'] = 'morfira-admins';
    process.env['OIDC_REDIRECT_URI'] = 'http://localhost:3001/api/auth/oidc/callback';
  }

  it('completes login end-to-end: /oidc/login redirect → callback → internal JWT in fragment', async () => {
    stubOidcEnv();
    stubIdp(''); // discovery only for the first leg

    const begin = await request(app).get('/api/auth/oidc/login');
    expect(begin.status).toBe(302);
    const idpUrl = new URL(begin.headers['location'] as string);
    expect(idpUrl.origin + idpUrl.pathname).toBe('https://idp.example/authorize');
    expect(idpUrl.searchParams.get('code_challenge_method')).toBe('S256');
    const state = idpUrl.searchParams.get('state')!;
    const nonce = idpUrl.searchParams.get('nonce')!;
    const cookie = begin.headers['set-cookie']![0]!;

    stubIdp(
      fakeIdToken({
        iss: 'https://idp.example',
        aud: 'morfira',
        exp: Math.floor(Date.now() / 1000) + 300,
        nonce,
        preferred_username: 'erika',
        groups: ['morfira-admins'],
      })
    );

    const cb = await request(app)
      .get(`/api/auth/oidc/callback?code=abc&state=${encodeURIComponent(state)}`)
      .set('Cookie', cookie);

    expect(cb.status).toBe(302);
    const target = cb.headers['location'] as string;
    expect(target).toContain('/login#token=');
    const token = decodeURIComponent(target.split('#token=')[1]!);
    const payload = decodeJwtPayload(token);
    expect(payload['username']).toBe('erika');
    expect(payload['isAdmin']).toBe(true);
    expect(payload['roles']).toEqual(['morfira-admins']);
    expect(payload['domain']).toBe('oidc');
  });

  it('rejects a callback with mismatching state (redirects with error, no token)', async () => {
    stubOidcEnv();
    stubIdp('');

    const begin = await request(app).get('/api/auth/oidc/login');
    const cookie = begin.headers['set-cookie']![0]!;

    const cb = await request(app)
      .get('/api/auth/oidc/callback?code=abc&state=forged')
      .set('Cookie', cookie);

    expect(cb.status).toBe(302);
    expect(cb.headers['location']).toContain('#error=');
    expect(cb.headers['location']).not.toContain('#token=');
  });

  it('reports redirect capability via /providers when oidc is active and configured', async () => {
    stubOidcEnv();
    const res = await request(app).get('/api/auth/providers');
    expect(res.body.data).toEqual({
      providers: [{ type: 'oidc', label: 'SSO', passwordLogin: false, redirectLogin: true }],
      defaultLocale: 'de',
    });
  });
});
