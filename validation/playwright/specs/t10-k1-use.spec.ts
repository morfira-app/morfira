import { test, expect } from '@playwright/test';
import { collectionTable, login } from '../helpers.js';
import { execSync } from 'node:child_process';

/**
 * T10 (document processing, multimodal) · channel K1: the app is built from platform primitives
 * (validation/t10/build-via-api). An uploaded receipt (image) is translated through the vision LLM
 * (ai_vision_extract) into structured fields (supplier/amount/date) by the row action "Auslesen" (extract).
 */
function db(sql: string): string {
  return execSync(`docker exec morfira-db psql -U morfira -d morfira -tAc ${JSON.stringify(sql)}`, {
    encoding: 'utf8',
  }).trim();
}


test('T10 Dokumenten-Verarbeitung — die App liest einen Beleg per Vision-LLM (K1)', async ({ page }) => {
  const appId = db("SELECT id FROM app.application WHERE slug='ki-dokument'");
  // ── AC1: action with ai_vision_extract step ──
  expect(db(`SELECT count(*) FROM app.application_action WHERE app_id=${appId} AND config::text LIKE '%ai_vision_extract%'`)).toBe('1');

  await login(page);

  // ── AC2: uploaded receipt is in the overview; click "Auslesen" (extract) ──
  await page.goto('/ki-dokument/uebersicht', { waitUntil: 'domcontentloaded' });
  await expect(page.getByText('rechnung.png').first()).toBeVisible({ timeout: 15_000 });
  await page.getByRole('button', { name: 'Auslesen' }).first().click();
  await page.waitForTimeout(6000); // Vision-LLM

  // ── AC3: the vision LLM has pulled the fields from the image ──
  expect(db(`SELECT lieferant::text FROM ${collectionTable(db, appId)} ORDER BY _erstellt DESC, record_key DESC LIMIT 1`), 'AC3: Lieferant').toBe('ACME GmbH');
  expect(db(`SELECT betrag::text FROM ${collectionTable(db, appId)} ORDER BY _erstellt DESC, record_key DESC LIMIT 1`), 'AC3: Betrag').toBe('1299');
  expect(db(`SELECT datum::text FROM ${collectionTable(db, appId)} ORDER BY _erstellt DESC, record_key DESC LIMIT 1`), 'AC3: Datum').toContain('2026');

  // ── AC4: overview shows the extracted fields ──
  await page.reload({ waitUntil: 'domcontentloaded' });
  await expect(page.getByText('ACME GmbH').first()).toBeVisible({ timeout: 15_000 });
  await expect(page.getByText('1299').first()).toBeVisible({ timeout: 15_000 });
  await page.screenshot({ path: '../artifacts/t10-k1-vision.png', fullPage: true });
});
