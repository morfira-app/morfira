import { test, expect } from '@playwright/test';
import { collectionTable, login } from '../helpers.js';
import { execSync } from 'node:child_process';

/**
 * T11 (approval with wait pause) · channel K1: a request was submitted for approval; the
 * workflow PAUSES at an approval point (validation/t11/build-via-api). In the browser the
 * approval-inbox element shows the open approval; "Approve" resumes the workflow → status approved.
 */
function db(sql: string): string {
  return execSync(`docker exec morfira-db psql -U morfira -d morfira -tAc ${JSON.stringify(sql)}`, {
    encoding: 'utf8',
  }).trim();
}


test('T11 Genehmigung mit Wartepause — Approval in der Inbox setzt den Workflow fort (K1)', async ({ page }) => {
  const appId = db("SELECT id FROM app.application WHERE slug='genehmigung-wait'");
  // ── AC1: workflow paused (one waiting run), request still open ──
  expect(Number(db("SELECT count(*) FROM app.workflow_run WHERE status='waiting'")), 'AC1: wartender Run').toBeGreaterThan(0);
  expect(db(`SELECT coalesce(status::text,'offen') FROM ${collectionTable(db, appId)} ORDER BY _erstellt DESC, record_key DESC LIMIT 1`), 'AC2: noch nicht entschieden').not.toBe('genehmigt');

  page.on('dialog', (d) => void d.accept());
  await login(page);

  // ── Approval inbox: open approval visible, click "Approve" ──
  await page.goto('/genehmigung-wait/genehmigungen', { waitUntil: 'domcontentloaded' });
  await expect(page.getByText('Bitte Antrag genehmigen').first()).toBeVisible({ timeout: 15_000 });
  await page.getByRole('button', { name: 'Approve' }).first().click();
  await page.waitForTimeout(2500);

  // ── AC3/AC4: the workflow has resumed → status approved ──
  expect(db(`SELECT status::text FROM ${collectionTable(db, appId)} ORDER BY _erstellt DESC, record_key DESC LIMIT 1`), 'AC3: nach Approval genehmigt').toBe('genehmigt');
  expect(db("SELECT count(*) FROM app.workflow_run r JOIN app.workflow w ON w.id=r.workflow_id WHERE w.name='Genehmigung-Wait' AND r.status='waiting'"), 'AC4: dieser Run wartet nicht mehr').toBe('0');
  await page.screenshot({ path: '../artifacts/t11-k1-approved.png', fullPage: true });
});
