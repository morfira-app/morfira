import { test, expect } from '@playwright/test';
import { collectionTable, login } from '../helpers.js';
import { execSync } from 'node:child_process';

/**
 * T6 (forwarding / outbound integration) · channel K1: two apps are built from platform primitives
 * (validation/t6/build-via-api). App A approves a request in the browser and forwards it via
 * http_request to the webhook of app B; app B creates it automatically.
 */
function db(sql: string): string {
  return execSync(`docker exec morfira-db psql -U morfira -d morfira -tAc ${JSON.stringify(sql)}`, {
    encoding: 'utf8',
  }).trim();
}


test('T6 Weiterleitung — App A genehmigt im Browser, App B empfängt automatisch (K1)', async ({ page }) => {
  const appA = db("SELECT id FROM app.application WHERE slug='genehmigung-weiterleitung'");
  const appB = db("SELECT id FROM app.application WHERE slug='eingang-extern'");
  // ── AC1: forwarding action with http_request ──
  expect(db(`SELECT count(*) FROM app.application_action WHERE app_id=${appA} AND config::text LIKE '%http_request%'`)).toBe('1');

  await login(page);

  // ── AC2: record request in app A ──
  await page.goto('/genehmigung-weiterleitung/antrag-stellen', { waitUntil: 'domcontentloaded' });
  await page.getByTestId('field-titel').fill('Dienstreise Berlin');
  await page.getByTestId('field-betrag').fill('800');
  await page.getByTestId('record-submit').click();
  await page.waitForTimeout(1500);

  // ── AC3: click "Weiterleiten" (forward) → status genehmigt (approved) + http_request to app B ──
  await page.goto('/genehmigung-weiterleitung/uebersicht', { waitUntil: 'domcontentloaded' });
  await expect(page.getByText('Dienstreise Berlin').first()).toBeVisible({ timeout: 15_000 });
  await page.locator('tr', { hasText: 'Dienstreise Berlin' }).getByRole('button', { name: 'Weiterleiten' }).click();
  await page.waitForTimeout(2500);
  expect(db(`SELECT status::text FROM ${collectionTable(db, appA)} WHERE titel::text='Dienstreise Berlin'`), 'AC3: App A genehmigt').toBe('genehmigt');

  // ── AC4: app B (second app) has automatically created the forwarded request ──
  expect(db(`SELECT titel::text FROM ${collectionTable(db, appB, 'eingaenge')} ORDER BY _erstellt DESC, record_key DESC LIMIT 1`), 'AC4: App B empfing').toBe('Dienstreise Berlin');
  expect(db(`SELECT quelle::text FROM ${collectionTable(db, appB)} ORDER BY _erstellt DESC, record_key DESC LIMIT 1`)).toBe('weitergeleitet');

  // View app B's inbound items in the browser (second app)
  await page.goto('/eingang-extern/uebersicht', { waitUntil: 'domcontentloaded' });
  await expect(page.getByText('Dienstreise Berlin').first()).toBeVisible({ timeout: 15_000 });
  await page.screenshot({ path: '../artifacts/t6-k1-forwarded.png', fullPage: true });
});
