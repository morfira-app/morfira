import { test, expect, request, type APIRequestContext, type Page } from '@playwright/test';

/**
 * Browser acceptance of the table capabilities from ADR 0072–0076.
 *
 * **Why a browser test at all:** the computations behind them are covered by Vitest —
 * aggregates, reorder positions, filter predicates, layout storage. What goes unnoticed there
 * is the absence of a handle: if the drag column no longer appears, the header aggregate ends up in
 * the wrong row or the layout is again in the browser instead of on the server, all
 * unit tests stay green. This smoke test covers exactly that class.
 *
 * The test **creates its own data and cleans it up** (own collection with `e2e_` prefix,
 * own page, own formula) — so it also runs against a populated dev DB without touching
 * existing data.
 */

const BASE = process.env['E2E_BASE_URL'] ?? 'http://localhost:5173';
const USER = process.env['E2E_USER'] ?? 'admin';
const PASS = process.env['E2E_PASS'] ?? process.env['DEV_LOGIN_PASSWORD'] ?? '';

const COLLECTION = 'e2e_tabelle';
const FUNKTION = 'e2e_betrag_doppelt';
const PAGE_SLUG = 'e2e-tabelle';

/** Four rows whose numbers make every checked computation unambiguous (mean 231.25 · sum 925). */
const ZEILEN = [
  {
    titel: 'Alpha',
    position: 10,
    betrag: 100,
    status: 'offen',
    aktiv: true,
    termin: '2026-01-05T09:30:00',
  },
  {
    titel: 'Beta',
    position: 20,
    betrag: 250,
    status: 'geprüft',
    aktiv: false,
    termin: '2026-01-05T14:00:00',
  },
  {
    titel: 'Gamma',
    position: 30,
    betrag: 75,
    status: 'offen',
    aktiv: true,
    termin: '2026-01-06T11:15:00',
  },
  {
    titel: 'Delta',
    position: 40,
    betrag: 500,
    status: 'erledigt',
    aktiv: false,
    termin: '2026-01-07T16:45:00',
  },
];

let api: APIRequestContext;
/** The setup's auth header — cleanup needs it without logging in a second time. */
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

test.beforeAll(async () => {
  const { ctx, headers } = await apiLogin();
  api = ctx;
  auth = headers;
  test.info().annotations.push({ type: 'base', description: BASE });

  // The first app in the list — `global-setup` ensures there is one.
  const apps = (await (await api.get('/api/admin/apps', { headers })).json()).data as Array<{
    id: number;
    slug: string;
  }>;
  const app = apps[0];
  if (!app) throw new Error('E2E: keine App vorhanden');
  appId = app.id;
  appSlug = app.slug;

  await api.put(`/api/admin/apps/${appId}/records/schemas/${COLLECTION}`, {
    headers,
    data: {
      fields: [
        { name: 'titel', type: 'text', required: true },
        { name: 'position', type: 'number' },
        { name: 'betrag', type: 'number' },
        { name: 'status', type: 'text' },
        { name: 'aktiv', type: 'boolean' },
        { name: 'termin', type: 'text' },
      ],
    },
  });
  for (const data of ZEILEN) {
    await api.post(`/api/apps/${appId}/records/${COLLECTION}`, { headers, data: { data } });
  }

  await api.put(`/api/admin/apps/${appId}/js-functions/${FUNKTION}`, {
    headers,
    data: {
      description: 'E2E: Betrag verdoppelt',
      code: 'function transform(rows) { return rows.map(function (r) { return Number(r.betrag) * 2; }); }',
      inputExample: [{ betrag: 100 }],
    },
  });

  const page = (
    await (
      await api.post(`/api/admin/apps/${appId}/pages`, {
        headers,
        data: { slug: PAGE_SLUG, meta: { title: 'E2E Tabelle' } },
      })
    ).json()
  ).data as { id: number };
  pageId = page.id;

  await api.put(`/api/admin/pages/${pageId}`, {
    headers,
    data: {
      meta: { title: 'E2E Tabelle' },
      elements: [
        {
          element_type: 'table',
          ref_name: 'e2e_tabelle',
          sort_order: 1,
          config: {
            columns: [
              { field: 'titel', title: 'Titel', filter: { type: 'text' } },
              { field: 'status', title: 'Status', filter: { type: 'multiselect' } },
              { field: 'aktiv', title: 'Aktiv', filter: { type: 'boolean' } },
              { field: 'termin', title: 'Termin', filter: { type: 'datetime' } },
              { field: 'betrag', title: 'Betrag', footer: 'sum', headerAggregate: 'avg' },
              { field: 'doppelt', title: 'Doppelt', computed: { op: 'function', fn: FUNKTION } },
              { field: 'position', title: 'Pos' },
            ],
            options: {
              pagination: false,
              layoutPersist: true,
              exportXlsx: true,
              rowReorder: { field: 'position', builtin: 'record_reorder' },
            },
          },
          data_source: {
            type: 'record',
            collection: COLLECTION,
            orderBy: 'position',
            orderDir: 'asc',
          },
        },
      ],
      layout: { items: [{ elementId: 0, x: 0, y: 0, w: 12, h: 8 }] },
    },
  });
});

test.afterAll(async () => {
  if (!api) return;
  // Order matters: first the page (it refers to collection and formula). Each step
  // caught individually — a failed part must not leave the others behind.
  const headers = auth;
  await api.delete(`/api/admin/pages/${pageId}`, { headers }).catch(() => undefined);
  await api
    .delete(`/api/admin/apps/${appId}/records/collections/${COLLECTION}`, { headers })
    .catch(() => undefined);
  await api
    .delete(`/api/admin/apps/${appId}/js-functions/${FUNKTION}`, { headers })
    .catch(() => undefined);
  await api.dispose();
});

/** Logs in if the session is not yet established. */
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
    // No `networkidle`: the app keeps a permanent connection open for notifications, so the network
    // never goes quiet. The disappearance of the password field is the reliable signal.
    await expect(passwort).toHaveCount(0, { timeout: 20_000 });
  }
}

test('Tabelle: Funktions-Spalte, Kopf-Aggregat, Ziehen-Griff und neue Filter (ADR 0072–0076)', async ({
  page,
}) => {
  await login(page);
  await page.goto(`/${appSlug}/${PAGE_SLUG}`);
  await expect(page.getByRole('cell', { name: 'Alpha' })).toBeVisible({ timeout: 15_000 });

  // ── ADR 0073: the function column computed on the server (100→200, 250→500). Checked across
  // the whole row, because “500” also occurs as the amount of the fourth row. ──
  await expect(page.getByRole('row', { name: /Alpha .* 100 200 10/ })).toBeVisible();
  await expect(page.getByRole('row', { name: /Beta .* 250 500 20/ })).toBeVisible();

  // ── ADR 0076 (E3): the header aggregate sits ABOVE the rows, the footer keeps carrying the sum. ──
  await expect(page.locator('thead').getByText('231,25')).toBeVisible();
  await expect(page.locator('tfoot').getByText('925')).toBeVisible();

  // ── ADR 0074: the drag handle appears (sort field + reachable default action). ──
  await expect(page.locator('tbody [title*="ziehen" i]').first()).toBeVisible();

  // ── ADR 0076 (E5): the new filter widgets are rendered … ──
  const thead = page.locator('thead');
  await expect(thead.locator('select[multiple]')).toHaveCount(1);
  await expect(thead.locator('input[type="datetime-local"]')).toHaveCount(2);

  // … and the yes/no filter works: “aktiv” (active) hits Alpha and Gamma, not Beta.
  const janein = thead.locator('select:not([multiple])').first();
  await janein.selectOption('true');
  await expect(page.getByRole('cell', { name: 'Alpha' })).toBeVisible();
  await expect(page.getByRole('cell', { name: 'Beta' })).toHaveCount(0);
  await janein.selectOption('');
  await expect(page.getByRole('cell', { name: 'Beta' })).toBeVisible();

  // ── ADR 0075: the layout survives a fresh browser context — the device change at its core.
  // If it were in localStorage as before, the column would be there again. ──
  await page.getByRole('button', { name: /spalten/i }).click();
  await page.getByRole('checkbox', { name: 'Pos' }).uncheck();
  await page.keyboard.press('Escape');
  await expect(page.getByRole('columnheader', { name: 'Pos' })).toHaveCount(0);
  await page.waitForTimeout(1200); // wait for the debounced save (600 ms)

  const zweiterBrowser = await page.context().browser()!.newContext({
    ignoreHTTPSErrors: true,
    locale: 'de-DE',
  });
  try {
    const zweiteSeite = await zweiterBrowser.newPage();
    await login(zweiteSeite);
    await zweiteSeite.goto(`/${appSlug}/${PAGE_SLUG}`);
    await expect(zweiteSeite.getByRole('cell', { name: 'Alpha' })).toBeVisible({ timeout: 15_000 });
    await expect(zweiteSeite.getByRole('columnheader', { name: 'Pos' })).toHaveCount(0);
  } finally {
    await zweiterBrowser.close();
  }
});
