import { test, expect, type Page } from '@playwright/test';
import { collectionTable, login } from '../helpers.js';
import { execSync } from 'node:child_process';

/**
 * T3 (amount-dependent approval) · channel K1: the app is built from platform primitives
 * (validation/t3/build-via-api). Here the BRANCHING workflow is operated in the browser — two requests
 * (500 / 5000), each with "Prüfen" (check) clicked; the condition decides auto-genehmigt vs. manuelle-pruefung.
 */
function db(sql: string): string {
  return execSync(`docker exec morfira-db psql -U morfira -d morfira -tAc ${JSON.stringify(sql)}`, {
    encoding: 'utf8',
  }).trim();
}


async function submit(page: Page, titel: string, betrag: string) {
  await page.goto('/betragsgenehmigung/antrag-stellen', { waitUntil: 'domcontentloaded' });
  await page.getByTestId('field-titel').fill(titel);
  await page.getByTestId('field-betrag').fill(betrag);
  await page.getByTestId('record-submit').click();
  await page.waitForTimeout(1500);
}

test('T3 betragsabhängige Genehmigung — Verzweigung im Browser (K1)', async ({ page }) => {
  const appId = db("SELECT id FROM app.application WHERE slug='betragsgenehmigung'");
  // ── AC1: branching action exists ──
  expect(db(`SELECT count(*) FROM app.application_action WHERE app_id=${appId} AND config::text LIKE '%"condition"%'`)).toBe('1');

  await login(page);

  // ── AC2: two requests (small / large) ──
  await submit(page, 'Büromaterial', '500');
  await submit(page, 'Dienstwagen', '5000');

  // ── Check per row (the row action passes betrag → the condition branches) ──
  await page.goto('/betragsgenehmigung/uebersicht', { waitUntil: 'domcontentloaded' });
  await expect(page.getByText('Büromaterial').first()).toBeVisible({ timeout: 15_000 });
  await page.locator('tr', { hasText: 'Büromaterial' }).getByRole('button', { name: 'Pruefen' }).click();
  await page.waitForTimeout(1500);
  await page.locator('tr', { hasText: 'Dienstwagen' }).getByRole('button', { name: 'Pruefen' }).click();
  await page.waitForTimeout(1500);

  // ── AC3a/AC3b: both branches correct ──
  expect(db(`SELECT status::text FROM ${collectionTable(db, appId)} WHERE titel::text='Büromaterial'`), 'AC3a: 500 → then').toBe('auto-genehmigt');
  expect(db(`SELECT status::text FROM ${collectionTable(db, appId)} WHERE titel::text='Dienstwagen'`), 'AC3b: 5000 → else').toBe('manuelle-pruefung');

  // ── AC4: overview shows both statuses ──
  await page.reload({ waitUntil: 'domcontentloaded' });
  await expect(page.getByText('auto-genehmigt').first()).toBeVisible({ timeout: 15_000 });
  await expect(page.getByText('manuelle-pruefung').first()).toBeVisible({ timeout: 15_000 });
  await page.screenshot({ path: '../artifacts/t3-k1-branched.png', fullPage: true });
});
