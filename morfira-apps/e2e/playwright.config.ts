import { defineConfig, devices } from '@playwright/test';

/**
 * Playwright E2E smoke tests.
 *
 * Deliberately placed **outside** `apps/*` so that vitest, eslint (`eslint src`) and `turbo test`
 * do not pick them up — they are started only explicitly via `pnpm test:e2e`. The tests
 * run against the **running** dev stack (DB + backend :3001 + frontend :5173); for setup see
 * `e2e/README.md`. Browsers are obtained through the normal Playwright resolution
 * (`pnpm exec playwright install chromium`).
 */
export default defineConfig({
  testDir: '.',
  testMatch: '**/*.spec.ts',
  // Seeds an app if needed (fresh CI DB), no-op against a populated DB — see global-setup.ts.
  globalSetup: './global-setup.ts',
  fullyParallel: false,
  forbidOnly: !!process.env['CI'],
  retries: process.env['CI'] ? 1 : 0,
  reporter: 'list',
  use: {
    baseURL: process.env['E2E_BASE_URL'] ?? 'http://localhost:5173',
    // The bundle instance on the LAN runs its own CA (`docs/HTTPS.md`); without this exception
    // `E2E_BASE_URL=https://…` could not be driven. For the dev stack on localhost
    // (http) the setting has no effect.
    ignoreHTTPSErrors: true,
    // Force German (product default locale): otherwise the i18next LanguageDetector follows the
    // browser language (Playwright default = en-US) and the German label selectors do not match.
    locale: 'de-DE',
    // Start logged in (see global-setup): without it every test logs in individually and the
    // suite runs into the login rate limit (10/min) — visible as `429` in tests that have
    // nothing to do with the product.
    storageState: 'e2e/.auth-state.json',
    trace: 'on-first-retry',
    screenshot: 'only-on-failure',
  },
  projects: [{ name: 'chromium', use: { ...devices['Desktop Chrome'], locale: 'de-DE' } }],
});
