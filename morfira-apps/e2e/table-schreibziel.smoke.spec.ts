import { test, expect, request, type APIRequestContext, type Page } from '@playwright/test';

/**
 * Browser acceptance of ADR 0228: a table reads via SQL (with join and computed column) and writes
 * via the standard actions into the chosen target table (`options.editing.targetCollection`).
 *
 * **Why a browser test:** the target rule and the editor findings are covered by Vitest. Whether the running
 * table really opens an SQL cell for editing, whether “Neue Zeile” (new row) appears and whether after
 * writing the **query** reloads (join column and computed column included), nobody sees there.
 *
 * Own data with `e2e_` prefix, own page — created and cleaned up again.
 */

const BASE = process.env['E2E_BASE_URL'] ?? 'http://localhost:5173';
const USER = process.env['E2E_USER'] ?? 'admin';
const PASS = process.env['E2E_PASS'] ?? process.env['DEV_LOGIN_PASSWORD'] ?? '';

const RECHNUNGEN = 'e2e_sz_rechnung';
const KUNDEN = 'e2e_sz_kunde';
const PAGE_SLUG = 'e2e-schreibziel';

let api: APIRequestContext;
let auth: Record<string, string>;
let appId: number;
let appSlug: string;
let pageId: number;

async function apiLogin(): Promise<{ ctx: APIRequestContext; headers: Record<string, string> }> {
  const ctx = await request.newContext({ baseURL: BASE, ignoreHTTPSErrors: true });
  const login = await ctx.post('/api/auth/login', { data: { username: USER, password: PASS } });
  if (!login.ok()) throw new Error(`E2E: Login fehlgeschlagen (${login.status()})`);
  return { ctx, headers: { Authorization: `Bearer ${(await login.json()).token}` } };
}

async function ok(res: Awaited<ReturnType<APIRequestContext['get']>>, what: string) {
  if (!res.ok()) throw new Error(`E2E-Setup ${what}: ${res.status()} ${await res.text()}`);
  return res;
}

test.beforeAll(async () => {
  const { ctx, headers } = await apiLogin();
  api = ctx;
  auth = headers;

  const apps = (await (await api.get('/api/admin/apps', { headers })).json()).data as Array<{
    id: number;
    slug: string;
  }>;
  const app = apps[0];
  if (!app) throw new Error('E2E: keine App vorhanden');
  appId = app.id;
  appSlug = app.slug;

  await ok(
    await api.put(`/api/admin/apps/${appId}/records/schemas/${KUNDEN}`, {
      headers,
      data: {
        fields: [
          { name: 'kundennr', type: 'text', required: true },
          { name: 'name', type: 'text' },
        ],
      },
    }),
    'Schema Kunden'
  );
  await ok(
    await api.put(`/api/admin/apps/${appId}/records/schemas/${RECHNUNGEN}`, {
      headers,
      data: {
        fields: [
          { name: 'nummer', type: 'text', required: true },
          { name: 'betrag', type: 'number' },
          { name: 'kundennr', type: 'text' },
        ],
      },
    }),
    'Schema Rechnungen'
  );
  await ok(
    await api.post(`/api/apps/${appId}/records/${KUNDEN}`, {
      headers,
      data: { data: { kundennr: 'K1', name: 'Müller GmbH' } },
    }),
    'Kunde'
  );
  await ok(
    await api.post(`/api/apps/${appId}/records/${RECHNUNGEN}`, {
      headers,
      data: { data: { nummer: 'R-100', betrag: 40, kundennr: 'K1' } },
    }),
    'Rechnung'
  );

  const page = (
    await (
      await ok(
        await api.post(`/api/admin/apps/${appId}/pages`, {
          headers,
          data: { slug: PAGE_SLUG, meta: { title: 'E2E Schreibziel' } },
        }),
        'Seite'
      )
    ).json()
  ).data as { id: number };
  pageId = page.id;

  await ok(
    await api.put(`/api/admin/pages/${pageId}`, {
      headers,
      data: {
        meta: { title: 'E2E Schreibziel' },
        elements: [
          {
            element_type: 'table',
            ref_name: 'e2e_schreibziel',
            sort_order: 1,
            config: {
              columns: [
                { field: 'record_key', title: 'Schlüssel', visible: false },
                { field: 'nummer', title: 'Nummer', edit: { editable: true, required: true } },
                { field: 'betrag', title: 'Betrag', edit: { editable: true, inputType: 'number' } },
                { field: 'brutto', title: 'Brutto' },
                { field: 'kunde_name', title: 'Kunde' },
              ],
              options: {
                pagination: false,
                editing: {
                  targetCollection: RECHNUNGEN,
                  saveBuiltin: 'record_save_cell',
                  addRow: { builtin: 'record_create', title: 'Neue Rechnung' },
                },
              },
            },
            data_source: {
              type: 'sql',
              query: `SELECT r.record_key, r.nummer, r.betrag, r.betrag * 2 AS brutto, k.name AS kunde_name
                        FROM ${RECHNUNGEN} r LEFT JOIN ${KUNDEN} k ON k.kundennr = r.kundennr
                       ORDER BY r.nummer`,
            },
          },
        ],
        layout: { items: [{ elementId: 0, x: 0, y: 0, w: 12, h: 8 }] },
      },
    }),
    'Seiteninhalt'
  );
});

test.afterAll(async () => {
  if (!api) return;
  const headers = auth;
  await api.delete(`/api/admin/pages/${pageId}`, { headers }).catch(() => undefined);
  for (const c of [RECHNUNGEN, KUNDEN]) {
    await api
      .delete(`/api/admin/apps/${appId}/records/collections/${c}`, { headers })
      .catch(() => undefined);
  }
  await api.dispose();
});

async function login(page: Page): Promise<void> {
  await page.goto('/');
  const passwort = page.locator('input[type="password"]');
  if (await passwort.isVisible().catch(() => false)) {
    await page.locator('input').first().fill(USER);
    await passwort.fill(PASS);
    await page
      .getByRole('button')
      .filter({ hasText: /anmelden|login/i })
      .first()
      .click();
    await expect(passwort).toHaveCount(0, { timeout: 20_000 });
  }
}

test('SQL-Tabelle schreibt über die Standard-Aktionen in die Zieltabelle (ADR 0228)', async ({
  page,
}) => {
  await login(page);
  await page.goto(`/${appSlug}/${PAGE_SLUG}`);
  await expect(page.getByRole('row', { name: /R-100 .*40 .*80 .*Müller GmbH/ })).toBeVisible({
    timeout: 15_000,
  });

  // ── Edit cell: double click opens the input, Enter writes into the target table; afterwards
  // the query reloads — the computed column shows the new value, the join name stays. ──
  await page.getByRole('cell', { name: '40', exact: true }).locator('span').first().dblclick();
  const eingabe = page.locator('tbody input').first();
  await eingabe.fill('55');
  await eingabe.press('Enter');
  await expect(page.getByRole('row', { name: /R-100 .*55 .*110 .*Müller GmbH/ })).toBeVisible({
    timeout: 10_000,
  });

  // ── New row: the button is there (before it was missing entirely for an SQL source), the window
  // captures only the editable columns, the new record appears via the query. ──
  await page.getByRole('button', { name: /zeile/i }).click();
  const fenster = page.locator('.fixed.inset-0').filter({ hasText: 'Neue Rechnung' });
  await expect(fenster.locator('label')).toHaveText(['Nummer *', 'Betrag']);
  await fenster.locator('input').nth(0).fill('R-200');
  await fenster.locator('input').nth(1).fill('7');
  await fenster.getByRole('button', { name: 'Speichern' }).click();
  await expect(page.getByRole('row', { name: /R-200 .*7 .*14/ })).toBeVisible({ timeout: 10_000 });

  // ── The data itself, not just the display: both writes are in the table.
  const gespeichert = (
    await (
      await api.get(`/api/admin/apps/${appId}/records/${RECHNUNGEN}/sample?limit=25`, {
        headers: auth,
      })
    ).json()
  ).data as Array<{ nummer?: unknown; betrag?: unknown }>;
  expect(gespeichert.map((r) => `${String(r.nummer)}=${String(r.betrag)}`).sort()).toEqual([
    'R-100=55',
    'R-200=7',
  ]);
});

test('Editor: „Schreibt in Tabelle" zeigt das Ziel und schlägt es aus der Abfrage vor (ADR 0228)', async ({
  page,
}) => {
  const geladen = (await (await api.get(`/api/admin/pages/${pageId}`, { headers: auth })).json())
    .data as { elements: Array<{ id: number; element_type: string }> };
  const tabelleId = geladen.elements.find((e) => e.element_type === 'table')!.id;

  await login(page);
  await page.goto(`/admin/apps/${appId}/pages/${pageId}/edit`);
  await page.locator(`[data-element-id="${tabelleId}"]`).click();
  const p = page.locator('div.w-72').filter({ hasText: 'Eigenschaften' }).last();
  await expect(p.locator('input[value="e2e_schreibziel"]')).toBeVisible({ timeout: 10_000 });

  // The field sits above “Speichern” (Save) and carries the saved choice.
  const ziel = p
    .locator('label, div')
    .filter({ hasText: /^Schreibt in Tabelle/ })
    .locator('select');
  await expect(ziel.first()).toHaveValue(RECHNUNGEN);
  // Only fields of the target table are editable, the query delivers record_key — no finding.
  await expect(p.getByText(/nicht in der Zieltabelle/)).toHaveCount(0);
  await expect(p.getByText(/keine Spalte record_key/)).toHaveCount(0);

  // Without a choice the editor proposes the table after the first FROM — set only on click.
  await ziel.first().selectOption('');
  const vorschlag = p.getByRole('button', { name: `„${RECHNUNGEN}" aus der Abfrage übernehmen` });
  await expect(vorschlag).toBeVisible();
  await expect(ziel.first()).toHaveValue('');
  await vorschlag.click();
  await expect(ziel.first()).toHaveValue(RECHNUNGEN);
  await page.screenshot({ path: 'test-results/schreibziel-editor.png', fullPage: false });
});
