import { test, expect, request, type APIRequestContext, type Page } from '@playwright/test';

/**
 * Browser acceptance of the properties order from ADR 0082.
 *
 * **Why a browser test:** the canon itself is covered by `config-schema-kanon.test.ts`
 * (groups, number sequence, ranks, Duden) and the grouping by `config-facets.test.ts`. Both
 * check data and pure functions. What they **cannot** see: whether the panel actually shows this
 * order. If the core view stays empty because a rank does not arrive, a group disappears
 * behind a wrong filter or the search no longer finds its field — all unit tests
 * stay green, and the builder is again facing a list without order.
 *
 * That was exactly the starting point: 141 of 388 fields lay outside their group, and not a single
 * check raised an alarm.
 *
 * The test **creates its own page and cleans it up** — so it also runs against a
 * populated dev DB without touching existing data.
 */

const BASE = process.env['E2E_BASE_URL'] ?? 'http://localhost:5173';
const USER = process.env['E2E_USER'] ?? 'admin';
const PASS = process.env['E2E_PASS'] ?? process.env['DEV_LOGIN_PASSWORD'] ?? '';

const PAGE_SLUG = 'e2e-eigenschaften-panel';

let api: APIRequestContext;
let auth: Record<string, string>;
let appId: number;
let pageId: number;
/** Element IDs of the test page — the click goes on the tile, not on a text. */
let tabelleId: number;
let knopfId: number;

async function apiLogin(): Promise<{ ctx: APIRequestContext; headers: Record<string, string> }> {
  const ctx = await request.newContext({ baseURL: BASE, ignoreHTTPSErrors: true });
  const res = await ctx.post('/api/auth/login', { data: { username: USER, password: PASS } });
  if (!res.ok()) throw new Error(`E2E: Login fehlgeschlagen (${res.status()})`);
  const token = (await res.json()).token as string;
  return { ctx, headers: { Authorization: `Bearer ${token}` } };
}

test.beforeAll(async () => {
  const { ctx, headers } = await apiLogin();
  api = ctx;
  auth = headers;

  const apps = (await (await api.get('/api/admin/apps', { headers })).json()).data as Array<{
    id: number;
  }>;
  const app = apps[0];
  if (!app) throw new Error('E2E: keine App vorhanden');
  appId = app.id;

  const created = (
    await (
      await api.post(`/api/admin/apps/${appId}/pages`, {
        headers,
        data: { slug: PAGE_SLUG, meta: { title: 'E2E Eigenschaften-Panel' } },
      })
    ).json()
  ).data as { id: number };
  pageId = created.id;

  // A table (31 fields across five groups, with drawers) and a button (the
  // visibility conditions from ADR 0082 hang on `action.type`).
  await api.put(`/api/admin/pages/${pageId}`, {
    headers,
    data: {
      meta: { title: 'E2E Eigenschaften-Panel' },
      elements: [
        {
          element_type: 'table',
          ref_name: 'e2e_panel_tabelle',
          sort_order: 1,
          config: { columns: [{ field: 'a', title: 'A' }], options: { pagination: true } },
        },
        {
          element_type: 'button',
          ref_name: 'e2e_panel_knopf',
          sort_order: 2,
          config: { label: 'Auslösen', action: { type: 'run_action' } },
        },
      ],
      layout: {
        items: [
          { elementId: 0, x: 0, y: 0, w: 12, h: 6 },
          { elementId: 1, x: 0, y: 6, w: 3, h: 2 },
        ],
      },
    },
  });

  // Read the assigned IDs back: the canvas is driven through them.
  const geladen = (await (await api.get(`/api/admin/pages/${pageId}`, { headers })).json())
    .data as {
    elements: Array<{ id: number; element_type: string }>;
  };
  tabelleId = geladen.elements.find((e) => e.element_type === 'table')!.id;
  knopfId = geladen.elements.find((e) => e.element_type === 'button')!.id;
});

test.afterAll(async () => {
  if (!api) return;
  await api.delete(`/api/admin/pages/${pageId}`, { headers: auth }).catch(() => undefined);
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
    await expect(passwort).toHaveCount(0, { timeout: 20_000 });
  }
}

/** The properties panel of the editor shell (`w-72`, rule 19a). */
function panel(page: Page) {
  return page.locator('div.w-72').filter({ hasText: 'Eigenschaften' }).last();
}

/**
 * Selects an element in the canvas — via its **id**, not via a text: the editor draws
 * placeholder tiles with the type name (“Tabelle” (table), “Button”), and the same text is also in the
 * building-block palette. A misclick there creates a new element instead of selecting the intended
 * one — the test would then happily check a fresh element with nothing but default values.
 */
async function waehleElement(page: Page, elementId: number, ref: string): Promise<void> {
  await page.locator(`[data-element-id="${elementId}"]`).click();
  await expect(panel(page).locator('input[value="' + ref + '"]')).toBeVisible({ timeout: 10_000 });
}

test('Eigenschaften-Panel: Kern, Fächer, Schubladen und Suche (ADR 0082)', async ({ page }) => {
  await login(page);
  await page.goto(`/admin/apps/${appId}/pages/${pageId}/edit`);
  await waehleElement(page, tabelleId, 'e2e_panel_tabelle');
  const p = panel(page);

  // ── Core view: the few effective fields, not all 31 ────────────────
  await expect(p.locator('[data-facet="core"]')).toBeVisible();
  await expect(p.getByText(/\d+ von \d+/)).toBeVisible();
  await expect(p.getByText('Spalten', { exact: true })).toBeVisible();
  // An advanced field does **not** belong in the core.
  await expect(p.getByText('Pflicht-Parameter')).toHaveCount(0);

  // ── Group 7 is at the end, not at the start ──────────────────────────────────
  const platzierung = p.getByText('PLATZIERUNG');
  await expect(platzierung).toBeVisible();
  const kernBox = await p.locator('[data-facet="core"]').boundingBox();
  const platzBox = await platzierung.boundingBox();
  expect(kernBox && platzBox && platzBox.y > kernBox.y).toBe(true);

  // ── Group view: fixed order with drawers ────────────────────────
  await p.getByText('Alle Fächer zeigen').click();
  for (const fach of ['Daten', 'Darstellung', 'Ordnung', 'Verhalten', 'Ausgabe']) {
    await expect(p.locator(`[data-facet="${fach}"]`)).toBeVisible();
  }
  // The group “Ordnung” (Order) holds nine fields and is therefore split into two drawers.
  await expect(p.locator('[data-drawer="Zeilen"]')).toBeVisible();
  await expect(p.locator('[data-drawer="Spalten"]')).toBeVisible();

  // The order of the groups is the canonical one — it used to come from the number of the
  // respective first field, which produced 37 different orders.
  const daten = await p.locator('[data-facet="Daten"]').boundingBox();
  const ausgabe = await p.locator('[data-facet="Ausgabe"]').boundingBox();
  expect(daten && ausgabe && daten.y < ausgabe.y).toBe(true);

  // ── Advanced stays in the group, behind “+ n weitere” (+ n more) ─────────────────
  const mehr = p.locator('button', { hasText: /^\+ \d+ weitere$/ });
  expect(await mehr.count()).toBeGreaterThan(0);
  await expect(p.getByText('Serverseitig laden')).toHaveCount(0);
  await mehr.first().click();
  await expect(p.getByText('Serverseitig laden')).toBeVisible();

  // ── Search: finds a field without knowing its group ──────────────────
  await p.locator('input[type="search"]').fill('dateiname');
  await expect(p.getByText(/1 Treffer/)).toBeVisible();
  await expect(p.getByText('Dateiname')).toBeVisible();
  // The hit names its group — exactly the sense of place it conveys.
  await expect(p.getByText('Ausgabe', { exact: true }).first()).toBeVisible();

  await p.locator('input[type="search"]').fill('gibtesnicht');
  await expect(p.getByText(/Keine Eigenschaft/)).toBeVisible();
  await p.locator('input[type="search"]').fill('');

  // ── Full view: all groups side by side ─────────────────────────────────
  await p.getByText('Alle Einstellungen').click();
  const dialog = page.locator('div.max-w-5xl');
  await expect(dialog.getByText(/alle \d+ Einstellungen/)).toBeVisible();
  // Nothing is hidden here: the advanced field is also open.
  await expect(dialog.getByText('Serverseitig laden')).toBeVisible();
  await page.keyboard.press('Escape');
  await expect(dialog).toHaveCount(0);
});

test('Knopf: wirkungslose Felder erscheinen erst, wenn sie wirken (ADR 0082)', async ({ page }) => {
  await login(page);
  await page.goto(`/admin/apps/${appId}/pages/${pageId}/edit`);
  await waehleElement(page, knopfId, 'e2e_panel_knopf');
  const p = panel(page);

  await p.getByText('Alle Fächer zeigen').click();

  // With “Aktion ausführen” (run action), target address and event name do nothing — before, they were
  // still in the panel, empty and without effect.
  await expect(p.getByText('Ablauf', { exact: true })).toBeVisible();
  await expect(p.getByText('Ziel-Adresse')).toHaveCount(0);
  await expect(p.getByText('Ereignis-Name')).toHaveCount(0);

  // Switch to “Navigation” — now the address is the field that counts. Access goes
  // via the `data-testid` of the field row: `.first()` would hit the style select from group 3, which sits
  // further up.
  await p.locator('[data-testid="cfg-action.type"]').selectOption('navigate');
  await expect(p.getByText('Ziel-Adresse')).toBeVisible();
  await expect(p.getByText('Ablauf', { exact: true })).toHaveCount(0);
});
