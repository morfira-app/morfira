import { test, expect } from '@playwright/test';
import { collectionTable, login } from '../helpers.js';
import { execSync } from 'node:child_process';

/**
 * T5 (automatic webhook inbound) · channel K1: the app is built from platform primitives
 * (validation/t5/build-via-api). Here an EXTERNAL HTTP POST (without auth) triggers the automatic
 * processing — no button, no login. Afterwards the overview shows the auto-processed requests.
 */
function db(sql: string): string {
  return execSync(`docker exec morfira-db psql -U morfira -d morfira -tAc ${JSON.stringify(sql)}`, {
    encoding: 'utf8',
  }).trim();
}


test('T5 automatischer Webhook-Eingang — externer POST verarbeitet automatisch (K1)', async ({ page, request }) => {
  const appId = db("SELECT id FROM app.application WHERE slug='webhook-eingang'");
  const token = db(`SELECT webhook_token FROM app.application_action WHERE app_id=${appId} AND name='Auto-Eingang'`);
  // ── AC1: webhook-triggered action with token ──
  expect(token.length, 'AC1: Webhook-Token gesetzt').toBeGreaterThan(10);

  // ── AC2: two external POSTs (NO auth header) ──
  const r1 = await request.post(`/api/hooks/${token}`, { data: { titel: 'Büromaterial', betrag: 500 } });
  const r2 = await request.post(`/api/hooks/${token}`, { data: { titel: 'Dienstwagen', betrag: 5000 } });
  expect(r1.ok() && r2.ok(), 'AC2: Webhook nimmt externe POSTs an').toBeTruthy();
  await page.waitForTimeout(1000);

  // ── AC3a/AC3b: created automatically + branched + notified ──
  expect(db(`SELECT status::text FROM ${collectionTable(db, appId)} WHERE titel::text='Büromaterial'`), 'AC3a').toBe('auto-genehmigt');
  expect(db(`SELECT status::text FROM ${collectionTable(db, appId)} WHERE titel::text='Dienstwagen'`), 'AC3b').toBe('manuelle-pruefung');
  expect(db(`SELECT count(*) FROM app.application_notification WHERE app_id=${appId}`), 'Benachrichtigungen').toBe('2');

  // ── AC4: overview shows the automatically processed requests ──
  await login(page);
  await page.goto('/webhook-eingang/uebersicht', { waitUntil: 'domcontentloaded' });
  await expect(page.getByText('Büromaterial').first()).toBeVisible({ timeout: 15_000 });
  await expect(page.getByText('auto-genehmigt').first()).toBeVisible({ timeout: 15_000 });
  await expect(page.getByText('manuelle-pruefung').first()).toBeVisible({ timeout: 15_000 });
  await page.screenshot({ path: '../artifacts/t5-k1-webhook.png', fullPage: true });
});
