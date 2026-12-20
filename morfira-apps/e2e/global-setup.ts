import { writeFileSync } from 'node:fs';
import { request, type FullConfig } from '@playwright/test';

/**
 * Ensures before the E2E tests that **at least one app** exists: the post-login redirect of the
 * `AppShell` needs an app (the DB console itself has lived app-less since ADR 0434 under
 * `/admin-global/operations?tab=diagnose`). On a fresh CI DB a smoke app is created via API; against an already
 * populated (dev) DB this is a **no-op** (no data pollution).
 *
 * Runs via the frontend `/api` proxy (= the same origin as the browser), not directly against :3001.
 *
 * **And stores the logged-in state** (`STORAGE_STATE`), which `playwright.config.ts` hands to all tests.
 * Without it **every** browser test logs in individually, and login is limited to
 * 10 attempts per minute (`middleware/rate-limit.ts`, group `auth`): from about a dozen
 * tests on the suite fails row after row with `429` — not because of a bug in the product, but because of
 * its own login traffic. Noticed when the second acceptance spec was added.
 */
const BASE = process.env['E2E_BASE_URL'] ?? 'http://localhost:5173';
const USER = process.env['E2E_USER'] ?? 'admin';
const PASS = process.env['E2E_PASS'] ?? process.env['DEV_LOGIN_PASSWORD'] ?? '';
/** Location of the logged-in state — read by `playwright.config.ts` as `storageState`. */
export const STORAGE_STATE = 'e2e/.auth-state.json';

export default async function globalSetup(_config: FullConfig): Promise<void> {
  // `ignoreHTTPSErrors` belongs here AND in the config: a separate request context does not inherit the
  // project's `use` settings. Without it even the setup fails as soon as
  // `E2E_BASE_URL` points to the bundle instance with its own CA (`docs/HTTPS.md`).
  const ctx = await request.newContext({ baseURL: BASE, ignoreHTTPSErrors: true });
  try {
    const login = await ctx.post('/api/auth/login', { data: { username: USER, password: PASS } });
    if (!login.ok()) throw new Error(`E2E-Setup: Login fehlgeschlagen (${login.status()})`);
    const token = (await login.json()).token as string;
    const headers = { Authorization: `Bearer ${token}` };

    const list = await ctx.get('/api/admin/apps', { headers });
    const apps = ((await list.json()).data ?? []) as unknown[];
    if (apps.length === 0) {
      const res = await ctx.post('/api/admin/apps', {
        headers,
        data: { slug: 'e2e-smoke', name: 'E2E Smoke' },
      });
      if (!res.ok()) {
        throw new Error(
          `E2E-Setup: App-Seed fehlgeschlagen (${res.status()}): ${await res.text()}`
        );
      }
    }
    // The logged-in state for all tests: the auth store keeps token and user under
    // `morfira-auth` in localStorage (zustand/persist). One login for the whole suite.
    const payload = JSON.stringify({
      state: { token, user: decodeJwtPayload(token) },
      version: 0,
    });
    writeFileSync(
      STORAGE_STATE,
      JSON.stringify({
        cookies: [],
        origins: [{ origin: BASE, localStorage: [{ name: 'morfira-auth', value: payload }] }],
      }),
      'utf-8'
    );
  } finally {
    await ctx.dispose();
  }
}

/** The user part of the JWT — the same shape that `decodeJwt` produces in the auth store. */
function decodeJwtPayload(token: string): unknown {
  const part = token.split('.')[1];
  if (!part) return null;
  return JSON.parse(Buffer.from(part, 'base64url').toString('utf-8'));
}
