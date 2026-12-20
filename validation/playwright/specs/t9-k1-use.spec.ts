import { test, expect } from '@playwright/test';
import { collectionTable, login } from '../helpers.js';
import { execSync } from 'node:child_process';

/**
 * T9 (event-triggered cross-app workflow orchestration) · channel K1: two apps + a decoupled
 * workflow are built from platform primitives (validation/t9/build-via-api). In the browser a
 * button in app A triggers an action; its `action:completed` event AUTOMATICALLY triggers a workflow
 * that writes a log entry in app B cross-app — app A does not know app B.
 */
function db(sql: string): string {
  return execSync(`docker exec morfira-db psql -U morfira -d morfira -tAc ${JSON.stringify(sql)}`, {
    encoding: 'utf8',
  }).trim();
}


test('T9 cross-app Workflow — Button in App A triggert automatisch Protokoll in App B (K1)', async ({ page }) => {
  const appA = db("SELECT id FROM app.application WHERE slug='vorgang'");
  const appB = db("SELECT id FROM app.application WHERE slug='protokoll-extern'");
  const protoBefore = Number(db(`SELECT count(*) FROM ${collectionTable(db, appB, 'protokoll')}`));
  // ── AC1: workflow + event subscription exist ──
  const wfId = db("SELECT id FROM app.workflow WHERE name='Vorgangs-Protokoll'");
  expect(wfId.length, 'AC1: Workflow').toBeGreaterThan(0);
  expect(db(`SELECT count(*) FROM app.workflow_subscription WHERE workflow_id=${wfId} AND event_pattern='action:completed'`), 'AC1: Subscription').toBe('1');

  await login(page);

  // ── AC2/AC3: click button in app A → action runs (fires action:completed) ──
  await page.goto('/vorgang/start', { waitUntil: 'domcontentloaded' });
  await page.getByRole('button', { name: 'Vorgang abschließen' }).click();
  await page.waitForTimeout(3000); // action + asynchronous workflow
  expect(Number(db(`SELECT count(*) FROM ${collectionTable(db, appA, 'vorgaenge')}`)), 'AC3: App A Vorgang').toBeGreaterThan(0);

  // ── AC4: the decoupled workflow wrote cross-app to app B ──
  expect(Number(db(`SELECT count(*) FROM ${collectionTable(db, appB, 'protokoll')}`)), 'AC4: App B Protokoll-Eintrag').toBe(protoBefore + 1);
  expect(db(`SELECT quell_app_id::text FROM ${collectionTable(db, appB, 'protokoll')} ORDER BY _erstellt DESC, record_key DESC LIMIT 1`), 'AC4: Quell-App = App A').toBe(appA);

  // View app B's log in the browser
  await page.goto('/protokoll-extern/uebersicht', { waitUntil: 'domcontentloaded' });
  await expect(page.getByText('Vorgang abgeschlossen').first()).toBeVisible({ timeout: 15_000 });
  await page.screenshot({ path: '../artifacts/t9-k1-orchestrated.png', fullPage: true });
});
