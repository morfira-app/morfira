import { test, expect } from '@playwright/test';
import { collectionTable, login } from '../helpers.js';
import { execSync } from 'node:child_process';

/**
 * K2 usage check: the app was built by the NL→app agent (gpt-4o-mini)
 * (see validation/k2/build-via-agent + reports). Here it is USED in the browser and checked against
 * the same acceptance criteria as K1.
 */
function db(sql: string): string {
  return execSync(`docker exec morfira-db psql -U morfira -d morfira -tAc ${JSON.stringify(sql)}`, {
    encoding: 'utf8',
  }).trim();
}


test('T1 K2 — agent-gebaute App nutzen + Akzeptanz', async ({ page }) => {
  // ── AC1: app exists with ≥2 pages (built by the agent) ──
  const pageCount = Number(
    db(
      "SELECT count(*) FROM app.application_page p JOIN app.application a ON a.id=p.app_id WHERE a.slug='besucherregistrierung'"
    )
  );
  expect(pageCount, 'AC1: ≥2 Seiten').toBeGreaterThanOrEqual(2);

  await login(page);

  // ── Use: fill in + submit form ──
  await page.goto('/besucherregistrierung/besucher-erfassen', { waitUntil: 'domcontentloaded' });
  await page.getByTestId('field-name').fill('Erika Mustermann');
  await page.getByTestId('field-firma').fill('Beispiel GmbH');
  await page.getByTestId('field-grund').fill('Wartung');
  await page.getByTestId('record-submit').click();
  await page.waitForTimeout(2000);

  // ── AC2/AC3: record in the collection 'besucher' with the correct name ──
  const savedName = db(
    `SELECT name::text FROM ${collectionTable(db, db("SELECT id FROM app.application WHERE slug='besucherregistrierung'"), 'besucher')} ORDER BY _erstellt DESC, record_key DESC LIMIT 1`
  );
  expect(savedName, 'AC2/AC3: name=Erika Mustermann').toBe('Erika Mustermann');

  // ── AC4: overview shows the record ──
  await page.goto('/besucherregistrierung/uebersicht', { waitUntil: 'domcontentloaded' });
  await expect(page.getByText('Erika Mustermann').first(), 'AC4: in der Tabelle sichtbar').toBeVisible({
    timeout: 15_000,
  });
  await page.screenshot({ path: '../artifacts/k2-agent-built-final.png', fullPage: true });
});
