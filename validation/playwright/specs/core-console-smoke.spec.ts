import { test, expect, type Page } from '@playwright/test';
import { login } from '../helpers.js';

// Core administration (bundle `bundles/core-console`, built-in part `core-verwaltung`). Since ADR 0452
// it lives in the Administration, instance level, section “KI & Wissen” (AI & Knowledge): every page is a tab
// of an entry under `/admin-global/<entry>?tab=<page>`. Checks the pages against the running
// stack — via the earlier address `/core-console/<page>`, so that the redirect to the
// new address is proven at the same time.
//
// The missing app used to be a `test.skip` here — sensible as long as the console was under construction
// (“the app is the DoD, not a prerequisite of the harness”). Meanwhile `validation.yml` seeds it
// before the run, and a skip would bring back exactly what made this harness worthless for six weeks:
// a green run in which nothing was checked. If the app is missing, that is now an
// error with instructions for action.

const APPS = process.env.APPS_URL ?? 'http://localhost:8081';

/**
 * Respect the budget of `/api/apps`: 120 requests per minute and address (Apps ADR 0388), and all
 * workers come from one address. A fresh page load costs around five of them (app list,
 * oversight counter, navigation, page, element types); the loops below load 13 pages fresh.
 * On 2026-12-06 a run without failed attempts blew the budget — `/nav` got 429, and the tab
 * “Werkzeuge” (Tools) stayed on its abbreviation “tools”. That is why the test reads the remainder from the
 * `RateLimit-*` headers (they count for the address, so for all workers together) and waits
 * for the window before the next call when it gets tight. Loosening the limit for the
 * run would be the wrong direction: what is tested is the bundle as it is shipped.
 */
const RESERVE = 25;
/** Last known state — per worker, across the tests (every test has a new page). */
let stand = { rest: Infinity, frei: 0 };
const beobachtet = new WeakSet<Page>();
async function budgetAbwarten(page: Page) {
  if (!beobachtet.has(page)) {
    beobachtet.add(page);
    page.on('response', (r) => {
      const pfad = new URL(r.url()).pathname;
      if (!pfad.startsWith('/api/apps') || /\/resolve\/?$/.test(pfad)) return;
      const rest = Number(r.headers()['ratelimit-remaining']);
      const reset = Number(r.headers()['ratelimit-reset']);
      if (Number.isFinite(rest) && Number.isFinite(reset)) {
        stand = { rest, frei: Date.now() + reset * 1000 };
      }
    });
  }
  // Unknown state (first call in the worker, or after waiting): ask once. Even a
  // rejected request carries the headers — the throttle sits before the login.
  if (stand.rest === Infinity) {
    const r = await page.request.get(`${APPS}/api/apps/element-types`);
    const rest = Number(r.headers()['ratelimit-remaining']);
    const reset = Number(r.headers()['ratelimit-reset']);
    if (Number.isFinite(rest) && Number.isFinite(reset)) {
      stand = { rest, frei: Date.now() + reset * 1000 };
    }
  }
  if (stand.rest >= RESERVE) return;
  const warten = Math.max(0, stand.frei - Date.now()) + 1000;
  // The waiting time does not count towards the test's time limit — it measures the bundle, not the throttle.
  test.info().setTimeout(test.info().timeout + warten);
  await page.waitForTimeout(warten);
  stand = { rest: Infinity, frei: 0 };
}

async function gotoConsole(page: Page, slug: string) {
  await budgetAbwarten(page);
  await page.goto(`${APPS}/core-console/${slug}`, {
    waitUntil: 'domcontentloaded',
  });
  // The earlier address redirects to the tab in the administration (ADR 0452). Which entry
  // that is, is determined by the structure (ADR 0461) — `ai-…`, “Betrieb” (Operations) (`operations?tab=core-budgets`,
  // ADR 0462) or “Benachrichtigungen” (Notifications) (`notifications?tab=channels`). So all that is checked is
  // that the page arrives as a tab of an entry, not in which one: a fixed list of the
  // entries went stale with every move and turned the weekly run red without anything being broken.
  await expect(page).toHaveURL(new RegExp(`/admin-global/[a-z-]+\\?tab=(core-)?${slug}(&|$)`), {
    timeout: 15_000,
  });
  // If the built-in part is missing, the page says so itself (instead of “nicht gefunden” (not found)).
  const missing = await page
    .getByTestId(/^bestandteil-(eintrag|reiter)-hinweis$/)
    .isVisible()
    .catch(() => false);
  expect(
    missing,
    `Core-Verwaltung fehlt — die Bestandteile kommen mit der Version — "scripts/core-einrichten.sh" wartet auf den Abgleich.`
  ).toBe(false);
}

/** The name of the page is on the active tab; `main h1` carries the title of the entry (frame). */
const aktiverReiter = (page: Page) => page.locator('[role="tab"][aria-selected="true"]');

test('die neue Adresse öffnet Eintrag und Reiter direkt, mit genau einem Titel', async ({ page }) => {
  test.setTimeout(60_000);
  await login(page);
  // “KI-Modelle” (AI models) (ADR 0462): a mixed entry, the bundle's page as a tab.
  await page.goto(`${APPS}/admin-global/ai-models?tab=models`, { waitUntil: 'domcontentloaded' });
  await expect(page.locator('main h1')).toHaveCount(1, { timeout: 20_000 });
  await expect(page.locator('main h1')).toHaveText('KI-Modelle');
  await expect(aktiverReiter(page)).toHaveText('Modelle im Core');
});

test('Dashboard rendert die Betriebs-Kacheln (Phase 1)', async ({ page }) => {
  test.setTimeout(60_000);
  await login(page);
  await gotoConsole(page, 'dashboard');
  // metric-group from /stats + system health badge from /health
  await expect(page.getByText('Agenten-Läufe').first()).toBeVisible({
    timeout: 20_000,
  });
  await expect(page.getByText('Systemzustand').first()).toBeVisible();
  // Time window filter (dropdown paramKey=window) controls the timeseries chart
  await expect(page.getByText('Zeitfenster').first()).toBeVisible();
});

test('Monitoring rendert Kosten-KPI, Läufe- und Protokoll-Tabelle (Phase 1)', async ({ page }) => {
  test.setTimeout(60_000);
  await login(page);
  await gotoConsole(page, 'monitoring');
  await expect(page.getByText('Kosten (Fenster)').first()).toBeVisible({
    timeout: 20_000,
  });
  // Check the two tables via one of their columns each, not via a heading: the
  // `table` element does **not** render its `config.title` (there `title` is a column attribute,
  // see TableElement.tsx). The earlier selector `getByText('Agenten-Läufe')` therefore expected a
  // heading that never existed — it came from the dashboard, where the text comes from a KPI tile.
  // Column names are also the better proof: they show that the right table is there.
  // “Auslöser” (trigger) is carried by two tables (the runs and “Laufen gerade” (currently running)) — `first()` instead of a strict error.
  // The log table has been called “Meldung” (message) instead of “Logger” since the columns were translated.
  await expect(page.getByRole('columnheader', { name: 'Auslöser' }).first()).toBeVisible();
  await expect(page.getByRole('columnheader', { name: 'Meldung' })).toBeVisible();
});
test('Modelle: Liste + Neu-Anlegen-Drawer (Phase 2)', async ({ page }) => {
  test.setTimeout(60_000);
  await login(page);
  await gotoConsole(page, 'models');
  await expect(page.getByText('Modelle').first()).toBeVisible({
    timeout: 20_000,
  });
  await page.getByRole('button', { name: /Neues Modell/ }).click();
  const dialog = page.getByRole('dialog');
  await expect(dialog.getByRole('heading', { name: 'Neues Modell' })).toBeVisible({
    timeout: 5000,
  });
  // The dialog must CONTAIN the form, not just open: `models_new_dlg` had `children: []` in the bundle,
  // while `models_new_form` lay orphaned next to it — the button opened an empty
  // window, a model could not be created. Checking for a field (instead of just the title)
  // is the difference between “the dialog opens” and “you can do something”.
  await expect(dialog.locator('input, select, textarea').first()).toBeVisible({ timeout: 5000 });
});

test('Budgets: Liste + Neu-Anlegen-Drawer (Phase 2)', async ({ page }) => {
  test.setTimeout(60_000);
  await login(page);
  await gotoConsole(page, 'budgets');
  // On the tab, not on the word: “Budgets” appears first in a hidden `<option>` of the
  // tab selector for the phone, and `getByText(…).first()` got stuck there.
  await expect(aktiverReiter(page)).toHaveText('Budgets im Core', { timeout: 20_000 });
  await page.getByRole('button', { name: /Neues Budget/ }).click();
  await expect(page.getByRole('dialog').getByText('Budget anlegen')).toBeVisible({ timeout: 5000 });
});

test('API-Schlüssel: Liste + Erzeugen-Drawer mit Einmal-Anzeige-Hinweis (Phase 2)', async ({
  page,
}) => {
  test.setTimeout(60_000);
  await login(page);
  await gotoConsole(page, 'api-keys');
  // What is checked is the heading, not the earlier running text “nur einmal” (only once): the note that
  // the plaintext appears exactly once has been in the page help behind the “?” since the description expansion (H1–H6) —
  // the interface no longer carries explanations, and there is a guard of its own in the bundle test.
  // A smoke test that checks the old place is permanently red.
  await expect(aktiverReiter(page)).toHaveText('API-Schlüssel', { timeout: 20_000 });
  await page.getByRole('button', { name: /Neuer Schlüssel/ }).click();
  await expect(page.getByRole('dialog').getByText('Schlüssel anlegen')).toBeVisible({
    timeout: 5000,
  });
});

test('Einstellungen: Editor mit Standard, Einheit und Gruppen (H7)', async ({ page }) => {
  test.setTimeout(60_000);
  await login(page);
  await gotoConsole(page, 'settings');
  await expect(page.getByText('Einstellungen').first()).toBeVisible({
    timeout: 20_000,
  });

  // Until H7 there was a table next to the editor here, and this test looked for its column
  // “Kategorie” (category). The editor can now do everything it showed — it was removed, and
  // checking for it would be a weekly red run.
  await expect(page.locator('main table')).toHaveCount(0);

  // Anchored to ONE row, not to the page text: “Tage” (days) and “Sekunden” (seconds) also appear in the
  // descriptions (“TTL des Agent-Registry-Caches in Sekunden”, TTL of the agent registry cache in seconds). A text search over the page
  // therefore passed while default and unit in truth never arrived (PR #264).
  const zeile = page.locator('div.flex.items-start').filter({ hasText: 'agent_run_retention_days' }).first();
  await expect(zeile).toBeVisible({ timeout: 20_000 });
  await expect(zeile).toContainText('Tage');

  // The default appears only on deviation — it is the way back, not a label.
  const feld = zeile.locator('input[type="number"]');
  await feld.fill('7');
  await expect(zeile).toContainText('Standard: 90');
  const zuruecksetzen = zeile.getByRole('button', { name: /Zurücksetzen/i });
  await zuruecksetzen.click();
  await expect(feld).toHaveValue('90');

  // Group headings carry the category VALUES (agents, maintenance …), not the word.
  await expect(page.locator('main div.uppercase.tracking-wide').first()).toBeVisible();
});

test('Vorlagen: Liste + Anlegen-Drawer + Vorschau (Phase 2)', async ({ page }) => {
  test.setTimeout(60_000);
  await login(page);
  await gotoConsole(page, 'prompts');
  await expect(aktiverReiter(page)).toHaveText('Prompt-Vorlagen', { timeout: 20_000 });
  // Since ADR 0454 the preview is simply called “Vorschau” (Preview) (heading of the section).
  await expect(page.getByRole('heading', { name: 'Vorschau' })).toBeVisible();
  await page.getByRole('button', { name: /Neue Vorlage/ }).click();
  await expect(page.getByRole('dialog').getByText('Vorlage anlegen')).toBeVisible({
    timeout: 5000,
  });
});

// From here on the check is against the **name of the active tab**, not a word somewhere on the
// page. The names are in the bundle as `meta.title` — they can be looked up and do not change
// casually, whereas running text has moved into the page help since H1–H6. Until ADR 0452
// the title stood as `main h1` above the page; since then the frame carries the title of the entry.
test('Phase 3 Wissen/Autonomie: CRUD-Seiten rendern', async ({ page }) => {
  test.setTimeout(90_000);
  await login(page);
  for (const [slug, titel] of [
    ['collections', 'Collections'],
    ['sources', 'Quellen'],
    // “Kontakte” (Contacts) was dropped (ADR 0465); the channels are under “Benachrichtigungen” (Notifications).
    ['channels', 'Kanäle im Core'],
    ['notes', 'Notiz-Verwaltung'],
    ['tools-rag', 'Retrieval-Test'],
  ] as const) {
    await gotoConsole(page, slug);
    await expect(aktiverReiter(page), slug).toHaveText(titel, { timeout: 15_000 });
  }
});

test('Phase 4/5: Bausteine + LLMOps-Seiten rendern', async ({ page }) => {
  test.setTimeout(120_000);
  await login(page);
  for (const [slug, titel] of [
    ['mcp-servers', 'MCP-Server'],
    ['plugins', 'Plugins'],
    ['tools', 'Werkzeuge'],
    ['agents', 'Agenten'],
    ['setups', 'Assistenten'],
    ['eval', 'Eval-Datensätze'],
    ['traces', 'Traces'],
    ['playground', 'Playground'],
  ] as const) {
    await gotoConsole(page, slug);
    await expect(aktiverReiter(page), slug).toHaveText(titel, { timeout: 15_000 });
  }
});

// Stragglers: edit-in-drawer (F7/F8), versions/restore (F8), rich agent features, MCP test result display.
// TODO phase 3: knowledge/autonomy sections, retrieval test.
// TODO phase 4: agent detail (tabs/transfer-list), MCP test/discover, plugins scan.
// TODO phase 5: eval runs, traces waterfall, playground.
