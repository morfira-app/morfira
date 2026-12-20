import { test, expect, type Page } from '@playwright/test';
import { collectionTable, login } from '../helpers.js';
import { execSync } from 'node:child_process';

/**
 * T4 (approval with notification) · channel K1: the app is built from platform primitives
 * (validation/t4/build-via-api). Every condition branch does TWO things: set status AND
 * notify (notify). Operated here in the browser + DB acceptance (status + notifications).
 */
function db(sql: string): string {
  return execSync(`docker exec morfira-db psql -U morfira -d morfira -tAc ${JSON.stringify(sql)}`, {
    encoding: 'utf8',
  }).trim();
}


async function submit(page: Page, titel: string, betrag: string) {
  await page.goto('/genehmigung-benachrichtigung/antrag-stellen', { waitUntil: 'domcontentloaded' });
  await page.getByTestId('field-titel').fill(titel);
  await page.getByTestId('field-betrag').fill(betrag);
  await page.getByTestId('record-submit').click();
  await page.waitForTimeout(1500);
}

test('T4 Genehmigung mit Benachrichtigung — mehrstufige Zweige im Browser (K1)', async ({ page }) => {
  const appId = db("SELECT id FROM app.application WHERE slug='genehmigung-benachrichtigung'");
  // ── AC1: branching action WITH notify ──
  expect(db(`SELECT count(*) FROM app.application_action WHERE app_id=${appId} AND config::text LIKE '%"notify"%'`)).toBe('1');

  await login(page);
  await submit(page, 'Büromaterial', '500');
  await submit(page, 'Dienstwagen', '5000');

  await page.goto('/genehmigung-benachrichtigung/uebersicht', { waitUntil: 'domcontentloaded' });
  await expect(page.getByText('Büromaterial').first()).toBeVisible({ timeout: 15_000 });
  await page.locator('tr', { hasText: 'Büromaterial' }).getByRole('button', { name: 'Pruefen' }).click();
  await page.waitForTimeout(1500);
  await page.locator('tr', { hasText: 'Dienstwagen' }).getByRole('button', { name: 'Pruefen' }).click();
  await page.waitForTimeout(1500);

  // ── AC3a/AC3b: both branches set the status ──
  expect(db(`SELECT status::text FROM ${collectionTable(db, appId)} WHERE titel::text='Büromaterial'`)).toBe('auto-genehmigt');
  expect(db(`SELECT status::text FROM ${collectionTable(db, appId)} WHERE titel::text='Dienstwagen'`)).toBe('manuelle-pruefung');

  // ── AC4: each branch additionally produced the matching notification (side effect) ──
  expect(db(`SELECT count(*) FROM app.application_notification WHERE app_id=${appId} AND level='success'`), 'AC4: success-Notify (then)').toBe('1');
  expect(db(`SELECT count(*) FROM app.application_notification WHERE app_id=${appId} AND level='warning'`), 'AC4: warning-Notify (else)').toBe('1');

  await page.reload({ waitUntil: 'domcontentloaded' });
  await expect(page.getByText('auto-genehmigt').first()).toBeVisible({ timeout: 15_000 });
  await page.screenshot({ path: '../artifacts/t4-k1-notified.png', fullPage: true });
});
