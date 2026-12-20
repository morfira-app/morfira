import { test, expect, type Page } from '@playwright/test';

/**
 * Smoke test for the admin DB console (ADR 0036). Covers the graphical SQL builder with
 * **FK auto-join** (ADR 0008, stage 2) and the surfacing of real SQL errors — both purely
 * deterministic against the internal platform DB (schema `app`), independent of existing
 * user data. Prerequisite: running dev stack (see e2e/README.md).
 */

const USER = process.env['E2E_USER'] ?? 'admin';
const PASS = process.env['E2E_PASS'] ?? process.env['DEV_LOGIN_PASSWORD'] ?? '';

/** Dev login; waits until the shell has redirected into an app. */
async function login(page: Page): Promise<void> {
  await page.goto('/login');
  await page.locator('input[type=text]').fill(USER);
  await page.locator('input[type=password]').fill(PASS);
  await page.getByRole('button', { name: 'Anmelden' }).click();
  // Login → '/' → AppShell redirects (only from the exact root) to the first app '/<slug>'.
  await page.waitForURL(
    (url) => /^\/[^/]+/.test(url.pathname) && !url.pathname.startsWith('/login'),
    { timeout: 15_000 }
  );
  const slug = new URL(page.url()).pathname.split('/').filter(Boolean)[0];
  expect(slug, 'nach dem Login wird in eine App umgeleitet').toBeTruthy();
}

/**
 * Opens the console and selects the local platform DB as source. Since ADR 0098 it is the
 * “Diagnose” (diagnostics) tab in the operations bundle and, since ADR 0434, sits without an app in the address — the old
 * paths `/<slug>/admin/db-console` and `/<slug>/admin-global/operations` redirect there, but
 * the test deliberately goes to the real address.
 */
async function openConsoleWithLocalPool(page: Page): Promise<void> {
  await page.goto('/admin-global/operations?tab=diagnose');
  const source = page.locator('select');
  await source.waitFor({ timeout: 15_000 });
  await source.selectOption({ label: 'Plattform-DB (lokal)' });
}

/**
 * Clicks a table in the **canvas palette** (scoped to the diagram area `.h-80`). First waits
 * until the palette button exists — the canvas is loaded lazily (React Flow); until
 * then `.h-80` shows only the Suspense fallback without a palette.
 */
async function addCanvasTable(page: Page, name: string): Promise<void> {
  const present = (nm: string) =>
    Array.from(document.querySelectorAll('.h-80 button')).some(
      (b) => b.querySelector('span.truncate')?.textContent?.trim() === nm
    );
  await page.waitForFunction(present, name, { timeout: 20_000 });
  await page.locator('.h-80').evaluate((canvas, nm) => {
    const btn = Array.from(canvas.querySelectorAll('button')).find(
      (b) => b.querySelector('span.truncate')?.textContent?.trim() === nm
    );
    (btn as HTMLButtonElement).click();
  }, name);
  await page.waitForTimeout(300);
}

test('grafischer Builder füllt den JOIN aus einem Fremdschlüssel vor', async ({ page }) => {
  await login(page);
  await openConsoleWithLocalPool(page);

  await page.getByRole('button', { name: 'Grafisch', exact: true }).click();
  await page.locator('.h-80').waitFor({ timeout: 20_000 });

  // application (FROM) + application_action (JOIN) — FK app_id → application.id.
  await addCanvasTable(page, 'application');
  await addCanvasTable(page, 'application_action');

  // The builder's live preview shows the generated SQL.
  const sql = await page
    .locator('pre')
    .filter({ hasText: /select/i })
    .first()
    .innerText();
  // In the selected schema (`app`, preset) without prefix — the search path resolves it (ADR 0215).
  expect(sql).toMatch(/INNER JOIN\s+"application_action"/i);
  expect(sql).toMatch(/application\.id\s*=\s*application_action\.app_id/i); // FK auto-join
});

test('zeigt echte SQL-Fehler statt eines generischen 500', async ({ page }) => {
  await login(page);
  await openConsoleWithLocalPool(page);

  // Text mode (default): unqualified `application` (lives in schema `app`) → Postgres error.
  await page.locator('.cm-content').click();
  await page.keyboard.type('SELECT * FROM application');
  await page.getByRole('button', { name: 'Ausführen' }).click();

  await expect(page.getByText(/relation "application" does not exist/i)).toBeVisible({
    timeout: 10_000,
  });
});
