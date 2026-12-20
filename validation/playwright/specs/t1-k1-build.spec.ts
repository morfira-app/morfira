import { test, expect, type Page } from '@playwright/test';
import { collectionTable, login } from '../helpers.js';
import { execSync } from 'node:child_process';

/**
 * Golden case T1 (visitor registration), channel K1: BUILD the app through the browser editor
 * (click-add + test ids from D1) and USE it through the browser. Acceptance is checked by machine:
 * db = SQL against the DB container, ui = Playwright assertion.
 */
function db(sql: string): string {
  return execSync(`docker exec morfira-db psql -U morfira -d morfira -tAc ${JSON.stringify(sql)}`, {
    encoding: 'utf8',
  }).trim();
}

const FIELDS = JSON.stringify([
  { name: 'name', label: 'Name', type: 'text', required: true },
  { name: 'firma', label: 'Firma', type: 'text' },
  { name: 'grund', label: 'Grund', type: 'text' },
]);


async function save(page: Page) {
  await page.getByTestId('builder-save').click();
  await page.waitForTimeout(2000);
}

test('T1 Besucherregistrierung — Bau via Editor (K1) + Nutzung', async ({ page }) => {
  await login(page);

  // ── 1. Create app ─────────────────────────────────────────────────
  await page.goto('/admin-global/apps', { waitUntil: 'domcontentloaded' });
  await page.getByRole('button', { name: /\+ *new app/i }).click();
  await page.getByTestId('app-name').fill('Besucherregistrierung');
  await page.getByTestId('app-save').click();
  await page.waitForTimeout(1500);

  // ── 2. Page 1 "Besucher erfassen" (record visitor) + record-form ──
  await page.goto('/besucherregistrierung/page-builder', { waitUntil: 'domcontentloaded' });
  await page.getByRole('button', { name: /create first page/i }).click();
  await page.getByTestId('page-title').fill('Besucher erfassen');
  await page.getByTestId('page-create').click();
  await page.getByTestId('palette-record-form').click(); // click-add (D1) instead of drag
  await page.getByTestId('cfg-collection').fill('besucher');
  // `fields` is in the advanced section → open all <details> (locale-independent).
  await page.evaluate(() =>
    document.querySelectorAll('details').forEach((d) => ((d as HTMLDetailsElement).open = true))
  );
  await page.getByTestId('cfg-fields').fill(FIELDS);
  await save(page);

  // ── 3. Page 2 "Übersicht" (overview) + table (record data source) ─
  await page.getByRole('button', { name: /new page/i }).first().click();
  await page.getByTestId('page-title').fill('Übersicht');
  await page.getByTestId('page-create').click();
  await page.getByTestId('palette-table').click();
  await page.getByTestId('sidebar-tab-data').click();
  await page.getByTestId('ds-type').selectOption('record');
  await page.getByTestId('ds-collection').fill('besucher');
  await save(page);

  // ── AC1: app exists with ≥2 pages ─────────────────────────────────
  const pageCount = Number(
    db(
      "SELECT count(*) FROM app.application_page p JOIN app.application a ON a.id=p.app_id WHERE a.slug='besucherregistrierung'"
    )
  );
  expect(pageCount, 'AC1: App mit ≥2 Seiten').toBeGreaterThanOrEqual(2);

  // ── 4. USE: fill in + submit form ─────────────────────────────────
  await page.goto('/besucherregistrierung/besucher-erfassen', { waitUntil: 'domcontentloaded' });
  await page.getByTestId('field-name').fill('Erika Mustermann');
  await page.getByTestId('field-firma').fill('Beispiel GmbH');
  await page.getByTestId('field-grund').fill('Wartung');
  await page.getByTestId('record-submit').click();
  await page.waitForTimeout(2000);

  // ── AC2/AC3: record is in the collection 'besucher' with the correct name ──
  const savedName = db(
    `SELECT name::text FROM ${collectionTable(db, db("SELECT id FROM app.application WHERE slug='besucherregistrierung'"), 'besucher')} ORDER BY _erstellt DESC, record_key DESC LIMIT 1`
  );
  expect(savedName, 'AC2/AC3: Datensatz mit name=Erika Mustermann').toBe('Erika Mustermann');

  // ── AC4: overview shows the record ────────────────────────────────
  await page.goto('/besucherregistrierung/uebersicht', { waitUntil: 'domcontentloaded' });
  await expect(page.getByText('Erika Mustermann').first(), 'AC4: in der Tabelle sichtbar').toBeVisible({
    timeout: 15_000,
  });

  await page.screenshot({ path: '../artifacts/k1-clean-final.png', fullPage: true });
});
