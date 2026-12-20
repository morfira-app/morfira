import { test, expect, type Page } from '@playwright/test';
import { collectionTable, login } from '../helpers.js';
import { execSync } from 'node:child_process';

/**
 * T7 (AI categorization) · channel K1: the app is built from platform primitives
 * (validation/t7/build-via-api). Here the app ITSELF calls the LLM (ai_generate) — a free-text request
 * is automatically assigned to a category by the row action "Kategorisieren" (categorize).
 */
function db(sql: string): string {
  return execSync(`docker exec morfira-db psql -U morfira -d morfira -tAc ${JSON.stringify(sql)}`, {
    encoding: 'utf8',
  }).trim();
}


async function submit(page: Page, titel: string, beschreibung: string) {
  await page.goto('/ki-kategorisierung/antrag-stellen', { waitUntil: 'domcontentloaded' });
  await page.getByTestId('field-titel').fill(titel);
  await page.getByTestId('field-beschreibung').fill(beschreibung);
  await page.getByTestId('record-submit').click();
  await page.waitForTimeout(1500);
}

test('T7 KI-Kategorisierung — die App klassifiziert per LLM (K1)', async ({ page }) => {
  const appId = db("SELECT id FROM app.application WHERE slug='ki-kategorisierung'");
  // ── AC1: action with ai_generate step ──
  expect(db(`SELECT count(*) FROM app.application_action WHERE app_id=${appId} AND config::text LIKE '%ai_generate%'`)).toBe('1');

  await login(page);
  await submit(page, 'Laptop', 'Mein Laptop ist defekt und muss dringend ersetzt werden.');
  await submit(page, 'Konferenz', 'Ich beantrage eine Dienstreise nach Berlin zur Fachkonferenz.');

  await page.goto('/ki-kategorisierung/uebersicht', { waitUntil: 'domcontentloaded' });
  await expect(page.getByText('Laptop').first()).toBeVisible({ timeout: 15_000 });
  // "Kategorisieren" (categorize) per row → the app calls the LLM
  await page.locator('tr', { hasText: 'Laptop' }).getByRole('button', { name: 'Kategorisieren' }).click();
  await page.waitForTimeout(3000);
  await page.locator('tr', { hasText: 'Konferenz' }).getByRole('button', { name: 'Kategorisieren' }).click();
  await page.waitForTimeout(3000);

  // ── AC3a/AC3b: the LLM classified sensibly ──
  expect(db(`SELECT kategorie::text FROM ${collectionTable(db, appId)} WHERE titel::text='Laptop'`), 'AC3a: Laptop → IT').toBe('IT');
  expect(db(`SELECT kategorie::text FROM ${collectionTable(db, appId)} WHERE titel::text='Konferenz'`), 'AC3b: Konferenz → Reise').toBe('Reise');

  // ── AC4: overview shows the AI categories ──
  await page.reload({ waitUntil: 'domcontentloaded' });
  await expect(page.getByText('IT').first()).toBeVisible({ timeout: 15_000 });
  await expect(page.getByText('Reise').first()).toBeVisible({ timeout: 15_000 });
  await page.screenshot({ path: '../artifacts/t7-k1-classified.png', fullPage: true });
});
