import { test, expect } from '@playwright/test';
import { collectionTable, login } from '../helpers.js';
import { execSync } from 'node:child_process';

/**
 * T8 (AI field extraction) · channel K1: the app is built from platform primitives
 * (validation/t8/build-via-api). It reads an unstructured free text and pulls out structured
 * fields (applicant, amount, due date) via ai_extract — triggered by a row action.
 */
function db(sql: string): string {
  return execSync(`docker exec morfira-db psql -U morfira -d morfira -tAc ${JSON.stringify(sql)}`, {
    encoding: 'utf8',
  }).trim();
}


const TEXT =
  'Hiermit beantrage ich, Erika Mustermann, die Anschaffung eines neuen Laptops im Wert von 1299 Euro, benoetigt bis spaetestens 15.07.2026.';

test('T8 KI-Feldextraktion — die App zieht Felder aus Freitext (K1)', async ({ page }) => {
  const appId = db("SELECT id FROM app.application WHERE slug='ki-extraktion'");
  // ── AC1: action with ai_extract step ──
  expect(db(`SELECT count(*) FROM app.application_action WHERE app_id=${appId} AND config::text LIKE '%ai_extract%'`)).toBe('1');

  await login(page);

  // ── AC2: record free-text request ──
  await page.goto('/ki-extraktion/antrag-stellen', { waitUntil: 'domcontentloaded' });
  await page.getByTestId('field-text').fill(TEXT);
  await page.getByTestId('record-submit').click();
  await page.waitForTimeout(1500);

  // ── "Extrahieren" (extract) → the app reads the text and fills the fields ──
  await page.goto('/ki-extraktion/uebersicht', { waitUntil: 'domcontentloaded' });
  await expect(page.getByText('Erika Mustermann').first()).toBeVisible({ timeout: 15_000 });
  await page.getByRole('button', { name: 'Extrahieren' }).first().click();
  await page.waitForTimeout(4000);

  // ── AC3: structured fields extracted correctly ──
  expect(db(`SELECT antragsteller::text FROM ${collectionTable(db, appId)} ORDER BY _erstellt DESC, record_key DESC LIMIT 1`), 'AC3: Antragsteller').toBe('Erika Mustermann');
  expect(db(`SELECT betrag::text FROM ${collectionTable(db, appId)} ORDER BY _erstellt DESC, record_key DESC LIMIT 1`), 'AC3: Betrag').toBe('1299');
  expect(db(`SELECT faellig_am::text FROM ${collectionTable(db, appId)} ORDER BY _erstellt DESC, record_key DESC LIMIT 1`), 'AC3: Fälligkeit').toContain('2026-07');

  // ── AC4: overview shows the extracted fields ──
  await page.reload({ waitUntil: 'domcontentloaded' });
  await expect(page.getByText('1299').first()).toBeVisible({ timeout: 15_000 });
  await page.screenshot({ path: '../artifacts/t8-k1-extracted.png', fullPage: true });
});
