import { test, expect } from '@playwright/test';
import { collectionTable, login } from '../helpers.js';
import { execSync } from 'node:child_process';

/**
 * T2 (request workflow) · channel K1: the app is built from platform primitives
 * (validation/t2/build-via-api). Here the WORKFLOW is operated in the browser: submit request →
 * click "Genehmigen" (approve) → status transition offen→genehmigt (open→approved), visible in the overview.
 */
function db(sql: string): string {
  return execSync(`docker exec morfira-db psql -U morfira -d morfira -tAc ${JSON.stringify(sql)}`, {
    encoding: 'utf8',
  }).trim();
}


test('T2 Antragsworkflow — Genehmigung im Browser (K1)', async ({ page }) => {
  // ── AC1: app + 2 pages + approve action ──
  const appId = db("SELECT id FROM app.application WHERE slug='antragsworkflow'");
  expect(Number(db(`SELECT count(*) FROM app.application_page WHERE app_id=${appId}`))).toBeGreaterThanOrEqual(2);
  expect(Number(db(`SELECT count(*) FROM app.application_action WHERE app_id=${appId}`))).toBeGreaterThanOrEqual(1);

  await login(page);

  // ── Submit request ──
  await page.goto('/antragsworkflow/antrag-stellen', { waitUntil: 'domcontentloaded' });
  await page.getByTestId('field-titel').fill('Dienstreise Berlin');
  await page.getByTestId('field-antragsteller').fill('Erika Mustermann');
  await page.getByTestId('record-submit').click();
  await page.waitForTimeout(2000);

  // ── AC2: request exists (status still open/empty) ──
  const before = db(`SELECT coalesce(status::text,'(leer)') FROM ${collectionTable(db, appId, 'antraege')} ORDER BY _erstellt DESC, record_key DESC LIMIT 1`);
  expect(before, 'AC2: Antrag erfasst, Status noch nicht genehmigt').not.toBe('genehmigt');

  // ── Approval: request visible, click "Genehmigen" (approve) ──
  await page.goto('/antragsworkflow/genehmigung', { waitUntil: 'domcontentloaded' });
  await expect(page.getByText('Dienstreise Berlin').first()).toBeVisible({ timeout: 15_000 });
  await page.getByRole('button', { name: 'Genehmigen' }).first().click();
  await page.waitForTimeout(2500);

  // ── AC3: status transition to 'genehmigt' (approved) (action ran) ──
  const after = db(`SELECT status::text FROM ${collectionTable(db, appId, 'antraege')} ORDER BY _erstellt DESC, record_key DESC LIMIT 1`);
  expect(after, 'AC3: Genehmigen-Action setzte Status').toBe('genehmigt');

  // ── AC4: overview shows 'genehmigt' (approved) (after reload of the approver view) ──
  await page.reload({ waitUntil: 'domcontentloaded' });
  await expect(page.getByText('genehmigt').first(), 'AC4: Status in der Tabelle sichtbar').toBeVisible({ timeout: 15_000 });
  await page.screenshot({ path: '../artifacts/t2-k1-approved.png', fullPage: true });
});
