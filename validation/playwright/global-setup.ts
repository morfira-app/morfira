import { chromium, type FullConfig } from '@playwright/test';
import { mkdirSync } from 'node:fs';
import { dirname } from 'node:path';

import { login } from './helpers.js';

/**
 * Logs in **once** for the whole run and stores the session as `storageState`.
 *
 * Before, every test logged in individually. That worked as long as the harness had just under ten specs;
 * with fifteen, six tests fell over in one run — and in the login, not in their
 * own subject. A gate that fails on its own preparation says nothing about the product.
 *
 * The previous way of dealing with it was a 45-second timeout in the login helper — the small solution, whose
 * limit the comment there named itself. This file is the big one: one login instead of
 * fifteen.
 */

export const STORAGE_STATE = '../artifacts/_playwright-auth/state.json';

export default async function globalSetup(config: FullConfig) {
  const baseURL = config.projects[0]?.use?.baseURL ?? 'http://localhost:8081';
  // The language belongs in the context that logs in: the app stores it in `localStorage` while doing so,
  // and from there all tests inherit it through the `storageState` (playwright.config.ts).
  const locale = config.projects[0]?.use?.locale ?? 'de-DE';
  const ziel = new URL(STORAGE_STATE, `file://${process.cwd()}/`).pathname;
  mkdirSync(dirname(ziel), { recursive: true });

  const browser = await chromium.launch();
  // The `use` block of the configuration applies to the projects, **not** here: this setup builds
  // its context itself. `ignoreHTTPSErrors` must therefore appear in both places — otherwise
  // the whole run already fails at the login, before a single test runs (Caddy's
  // own CA, `docs/HTTPS.md`).
  const page = await browser.newPage({ baseURL, ignoreHTTPSErrors: true, locale });
  try {
    // Deliberately the same helper the specs use: two login paths would mean two places for
    // credentials and selectors — and the one nobody maintains fails at the most inopportune
    // moment. Exactly that happened on the first attempt (`APPS_USER` instead of `E2E_USER`).
    await login(page);
    await page.context().storageState({ path: ziel });
  } finally {
    await browser.close();
  }
}
