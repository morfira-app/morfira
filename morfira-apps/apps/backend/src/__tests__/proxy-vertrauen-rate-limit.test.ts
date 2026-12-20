import { describe, it, expect, vi, afterEach } from 'vitest';
import request from 'supertest';

/**
 * Guard for ADR 0177: the rate limits count per client — even behind two proxies.
 *
 * Under HTTPS, Caddy and the frontend's nginx sit in front of the backend. Caddy writes the client's
 * address into `X-Forwarded-For`, nginx appends Caddy's. With a fixed `trust proxy 1`,
 * `req.ip` was therefore always Caddy: all clients shared ONE login budget (10/min), and a
 * single one could lock sign-in for everyone. The hop count now comes from `TRUST_PROXY_HOPS`
 * (Compose sets 1 or 2); what is checked here is the behavior on the real limiter, not the number.
 */

vi.mock('../db/pool.js', () => ({
  pool: {
    query: vi.fn().mockResolvedValue({ rows: [], rowCount: 0 }),
    on: vi.fn(),
  },
  checkDbConnection: vi.fn().mockResolvedValue(true),
}));

import { createApp } from '../app.js';
import { config, loadConfig } from '../config.js';

// Documentation addresses (RFC 5737) for clients, a private network for the proxies.
const CLIENT_A = '198.51.100.10';
const CLIENT_B = '198.51.100.20';
const GEFAELSCHT = '203.0.113.99';
const CADDY = '172.18.0.5';
const LOGIN_BUDGET = 10; // authLimiter in middleware/rate-limit.ts

// `config` is the startup snapshot of the environment; `createApp()` reads the hop count from it on every
// call. Here it is set per case — the way Compose sets it via TRUST_PROXY_HOPS.
const START_HOPS = config.trustProxyHops;

function appMitHops(hops: number) {
  config.trustProxyHops = hops;
  return createApp();
}

function anmelden(app: ReturnType<typeof createApp>, xForwardedFor: string) {
  return request(app)
    .post('/api/auth/login')
    .set('X-Forwarded-For', xForwardedFor)
    .send({ username: 'probe', password: 'probe-passwort' });
}

afterEach(() => {
  config.trustProxyHops = START_HOPS;
});

describe('Rate-Limit je Client hinter dem TLS-Proxy (TRUST_PROXY_HOPS=2)', () => {
  it('ein Client, der sein Login-Budget verbraucht, sperrt einen anderen nicht', async () => {
    const app = appMitHops(2);
    // Chain Caddy → nginx: Caddy sets the client address, nginx appends Caddy's.
    for (let i = 0; i < LOGIN_BUDGET; i++) {
      const res = await anmelden(app, `${CLIENT_A}, ${CADDY}`);
      expect(res.status).not.toBe(429);
    }
    expect((await anmelden(app, `${CLIENT_A}, ${CADDY}`)).status).toBe(429);

    const anderer = await anmelden(app, `${CLIENT_B}, ${CADDY}`);
    expect(anderer.status).not.toBe(429);
  });

  it('ein vorangestellter falscher Eintrag entkommt dem eigenen Limit nicht', async () => {
    const app = appMitHops(2);
    for (let i = 0; i < LOGIN_BUDGET; i++) await anmelden(app, `${CLIENT_A}, ${CADDY}`);
    // What the client sends itself stands to the LEFT of what Caddy enters.
    const res = await anmelden(app, `${GEFAELSCHT}, ${CLIENT_A}, ${CADDY}`);
    expect(res.status).toBe(429);
  });
});

describe('Rate-Limit im Basis-Compose (Voreinstellung: ein Hop)', () => {
  it('ohne Angabe gilt ein Hop — ein gefälschter Eintrag ändert die Client-Adresse nicht', async () => {
    const app = appMitHops(loadConfig({}).trustProxyHops);
    // Only nginx in front: nginx appends the real client address.
    for (let i = 0; i < LOGIN_BUDGET; i++) await anmelden(app, CLIENT_A);
    expect((await anmelden(app, CLIENT_A)).status).toBe(429);
    expect((await anmelden(app, `${GEFAELSCHT}, ${CLIENT_A}`)).status).toBe(429);
    expect((await anmelden(app, CLIENT_B)).status).not.toBe(429);
  });
});

describe('TRUST_PROXY_HOPS wird streng gelesen', () => {
  it('nimmt eine Hop-Zahl an und fällt bei leerem Wert auf 1 zurück', () => {
    expect(loadConfig({}).trustProxyHops).toBe(1);
    expect(loadConfig({ TRUST_PROXY_HOPS: '' }).trustProxyHops).toBe(1);
    expect(loadConfig({ TRUST_PROXY_HOPS: '2' }).trustProxyHops).toBe(2);
    expect(loadConfig({ TRUST_PROXY_HOPS: '0' }).trustProxyHops).toBe(0);
  });

  it('verweigert „jedem vertrauen" und andere ungültige Werte, statt still eine Vorgabe zu nehmen', () => {
    for (const wert of ['true', 'loopback', '-1', '1.5', '11']) {
      expect(() => loadConfig({ TRUST_PROXY_HOPS: wert }), wert).toThrow();
    }
  });
});
